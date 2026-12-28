import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTION_MAX_LENGTH, QuestionStore } from '../dist/questions.js';

test('RP-19 a question is trimmed, bounded and starts unanswered', () => {
  const store = new QuestionStore();
  const q = store.add({ peerId: 'p1', displayName: 'Guest', text: '  When is the break?  ' }, 1000);
  assert.equal(q.text, 'When is the break?');
  assert.equal(q.answered, false);
  assert.equal(q.ts, 1000);
  assert.equal(store.add({ peerId: 'p1', displayName: 'Guest', text: '   ' }), undefined, 'blank is refused');
  const long = store.add({ peerId: 'p1', displayName: 'Guest', text: 'x'.repeat(500) });
  assert.equal(long.text.length, QUESTION_MAX_LENGTH);
  assert.equal(store.list().length, 2);
  const copy = store.list(); copy[0].answered = true;
  assert.equal(store.list()[0].answered, false, 'list returns copies');
});

test('RP-19 only a host may mark a question answered', () => {
  const store = new QuestionStore();
  const q = store.add({ peerId: 'p1', displayName: 'Guest', text: 'Hello?' });
  assert.equal(store.setAnswered(q.id, true, 'guest'), false, 'a guest cannot change state');
  assert.equal(store.setAnswered(q.id, true, 'assistant'), false, 'only host');
  assert.equal(store.list()[0].answered, false);
  assert.equal(store.setAnswered(q.id, true, 'host'), true);
  assert.equal(store.list()[0].answered, true);
  assert.equal(store.setAnswered('missing', true, 'host'), false);
  assert.equal(store.setAnswered(q.id, false, 'host'), true);
  assert.equal(store.list()[0].answered, false);
});

test('RP-19 the signalling handlers check role on the server and skip the lobby', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const start = src.indexOf("socket.on('question:add'");
  assert.ok(start > 0);
  const block = src.slice(start, src.indexOf("socket.on('approve-speak'", start));
  assert.ok(block.includes("questionStoreFor(roomId).setAnswered(String(data?.id ?? ''), Boolean(data?.answered), peer.role)"));
  assert.ok(block.includes('if (!peer || !roomId) return;'));
  assert.ok(src.includes("emit('questions', list)"));
  assert.ok(!src.includes("questionStores.get(roomId ?? '') ?? new QuestionStore()"), 'the store must not be captured at connect time');
  assert.ok(src.includes("questionStoreFor(roomId).add("), 'questions land in the room store');
  assert.ok(src.includes('for (const other of sfu.getRoom(roomId ?? \'\')?.listPeers() ?? []) io.to(other.id).emit(\'questions\', list)'), 'broadcast follows the room peer list, so lobby peers are excluded');
});
