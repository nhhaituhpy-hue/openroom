import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizePointer, pointerAllowed } from '../dist/pointer.js';

test('RP-38 the pointer is a fraction of the content area, clamped to it', () => {
  assert.deepEqual(normalizePointer({ x: 0.25, y: 0.75 }), { x: 0.25, y: 0.75 });
  assert.deepEqual(normalizePointer({ x: -0.4, y: 1.9 }), { x: 0, y: 1 }, 'outside the area is clamped');
  assert.deepEqual(normalizePointer({ x: '0.5', y: '0.5' }), { x: 0.5, y: 0.5 });
  assert.equal(normalizePointer({ x: Number.NaN, y: 0.5 }), null);
  assert.equal(normalizePointer({ x: 'left', y: 0.5 }), null);
  assert.equal(normalizePointer({ x: 0.5 }), null);
  assert.equal(normalizePointer(null), null);
  assert.equal(normalizePointer([0.1, 0.2]), null);
  assert.equal(pointerAllowed(true), true);
  assert.equal(pointerAllowed(false), false, 'not sharing, no pointer');
});

test('RP-38 only a peer who is sharing may point, others receive it, and it clears when the share stops', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const start = src.indexOf('--- Presenter pointer (RP-38)');
  const block = src.slice(start, start + 1000);
  assert.ok(block.includes("socket.on('pointer:move'"));
  assert.ok(block.includes('pointerAllowed(screenProducers.has(peer.id))'), 'the sender must be sharing a screen right now');
  assert.ok(block.includes('normalizePointer(data)'));
  assert.ok(block.includes('if (other.id !== peer.id)'), 'the sender does not get their own pointer back');
  assert.ok(block.includes("io.to(other.id).emit('pointer', { peerId: peer.id, x: pos.x, y: pos.y, active: true })"));
  const produce = src.slice(src.indexOf("socket.on('produce'"), src.indexOf("socket.on('produce'") + 1600);
  assert.ok(produce.includes("data?.appData?.mediaType === 'screen'") && produce.includes('screenProducers.set(peer.id, producer.id)'), 'a screen producer is remembered');
  const closed = src.slice(src.indexOf("room.on('producer:closed'"), src.indexOf("room.on('producer:closed'") + 420);
  assert.ok(closed.includes('screenProducers.get(peer.id) === producerId'));
  assert.ok(closed.includes("io.to(room.id).emit('pointer', { peerId: peer.id, x: 0, y: 0, active: false })"), 'the pointer is cleared when the screen share ends');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("dot.style.left = `${(at.x * 100).toFixed(2)}%`"), 'the dot is placed by percentage, so a resize keeps the spot');
  assert.ok(client.includes("dot.style.top = `${(at.y * 100).toFixed(2)}%`"));
  assert.ok(client.includes("this.socket.emit('pointer:move', { x, y })"));
  assert.ok(client.includes("if (!data.active) this.pointers.delete(data.peerId)"));
});
