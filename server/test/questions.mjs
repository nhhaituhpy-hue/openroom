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
  assert.equal(store.list()[0].votes, 0, 'a new question has no votes');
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

test('RP-20 one vote per peer, a second press takes it back, order follows votes', () => {
  const store = new QuestionStore();
  const a = store.add({ peerId: 'p1', displayName: 'A', text: 'first' }, 1000);
  const b = store.add({ peerId: 'p2', displayName: 'B', text: 'second' }, 2000);
  assert.equal(store.vote(a.id, 'p1'), true);
  assert.equal(store.vote(a.id, 'p1'), true, 'a second press is a withdrawal, not a second vote');
  assert.equal(store.list().find((q) => q.id === a.id).votes, 0);
  store.vote(b.id, 'p1'); store.vote(b.id, 'p2'); store.vote(b.id, 'p3');
  store.vote(a.id, 'p1'); store.vote(a.id, 'p2');
  assert.deepEqual(store.list().map((q) => [q.text, q.votes]), [['second', 3], ['first', 2]]);
  store.vote(a.id, 'p3');
  assert.deepEqual(store.list().map((q) => q.text), ['first', 'second'], 'a tie falls back to the time asked');
  assert.equal(store.vote('missing', 'p1'), false);
  assert.equal(store.list().find((q) => q.id === b.id).votes, 3, 'copies do not expose the ballot');
  store.clear();
  assert.deepEqual(store.list(), []);
});

test('RP-24 a question has its own interval and a refusal is reported', async () => {
  const { readFileSync } = await import('node:fs');
  const { QUESTION_INTERVAL_MS } = await import('../dist/questions.js');
  assert.equal(QUESTION_INTERVAL_MS, 2000, 'slower than the reaction interval');
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const add = src.slice(src.indexOf("socket.on('question:add'"), src.indexOf("socket.on('question:vote'"));
  assert.ok(src.includes('const questionLimiter = new ReactionLimiter(QUESTION_INTERVAL_MS);'), 'a separate limiter');
  assert.ok(add.includes("return ack?.({ error: 'slow-down' })"), 'the refusal is answered');
  assert.ok(add.includes("if (!added) return ack?.({ error: 'empty' })"));
  assert.ok(add.includes('ack?.({ ok: true })'));
  assert.ok(!add.includes('reactions.allow'), 'it no longer shares the reaction limiter');
});
