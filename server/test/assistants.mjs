import test from 'node:test';
import assert from 'node:assert/strict';
import { canApproveGuests, canCoordinateSpeak, canGrantAssistant, isAssistant } from '../dist/assistants.js';

test('RP-22 an assistant can approve guests and coordinate speaking, but stays a guest', () => {
  const host = { role: 'host' };
  const guest = { role: 'guest' };
  const helper = { role: 'guest', assistant: true };
  assert.equal(isAssistant(helper), true);
  assert.equal(isAssistant(guest), false);
  assert.equal(isAssistant(host), false, 'a host is never an assistant');
  assert.equal(canApproveGuests(host), true);
  assert.equal(canApproveGuests(guest), false, 'a plain guest cannot approve');
  assert.equal(canApproveGuests(helper), true);
  assert.equal(canCoordinateSpeak(helper), true);
  assert.equal(canCoordinateSpeak(guest), false);
});

test('RP-22 only a host grants the flag and never to another host', () => {
  const host = { role: 'host' };
  const guest = { role: 'guest' };
  const helper = { role: 'guest', assistant: true };
  assert.equal(canGrantAssistant(host, guest), true);
  assert.equal(canGrantAssistant(guest, guest), false, 'a guest cannot grant');
  assert.equal(canGrantAssistant(helper, guest), false, 'an assistant cannot grant');
  assert.equal(canGrantAssistant(host, host), false, 'a host is not made an assistant');
});

test('RP-22 host-only handlers stay closed to an assistant', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const decide = src.slice(src.indexOf("socket.on('waiting:decide'"), src.indexOf("socket.on('join'"));
  assert.ok(decide.includes('canApproveGuests(peer)'), 'waiting:decide uses the shared rule');
  assert.ok(decide.includes("if (peer.role === 'host' && !session?.active())"), 'the session check applies to hosts only');
  assert.ok(src.includes('if (p.role === \'host\' || isAssistant(p)) io.to(p.id).emit(event, data);'), 'assistants see the lobby list');
  const entry = src.slice(src.indexOf("socket.on('entry:set'"), src.indexOf("socket.on('entry:set'") + 400);
  assert.ok(entry.includes("peer?.role !== 'host'"), 'room settings stay host-only');
  const poll = src.slice(src.indexOf("socket.on('poll:open'"), src.indexOf("socket.on('poll:open'") + 300);
  assert.ok(poll.includes('open(peer.role'), 'opening a poll passes the real role to the store');
  const answer = src.slice(src.indexOf("socket.on('question:answer'"), src.indexOf("socket.on('question:answer'") + 300);
  assert.ok(answer.includes('peer.role'), 'marking a question answered passes the real role');
});

test('RP-23 speaking controls accept an assistant but never a plain guest', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const approve = src.slice(src.indexOf("socket.on('approve-speak'"), src.indexOf("socket.on('approve-speak'") + 220);
  assert.ok(approve.includes('canCoordinateSpeak(peer)'), 'approve-speak uses the shared coordination rule');
  const revoke = src.slice(src.indexOf("socket.on('revoke-speak'"), src.indexOf("socket.on('revoke-speak'") + 220);
  assert.ok(revoke.includes('canCoordinateSpeak(peer)'), 'revoke-speak uses the shared coordination rule');
  const lower = src.slice(src.indexOf("socket.on('lower-hand'"), src.indexOf("socket.on('lower-hand'") + 320);
  assert.ok(lower.includes('canCoordinateSpeak(peer)'), 'a host or assistant may lower someone else hand');
  assert.ok(!approve.includes("peer.role !== 'host'"), 'the old host-only guard is gone');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes('const coord = isHost || (this.assistant && !this.rest.paused);'));
  assert.ok(client.includes("} else if (kind === 'queue' && coord) {"));
  assert.ok(client.includes('if (isHost && !self && p.role === \'guest\') {'), 'granting and removal stay host-only');
});
