import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ANNOT_MAX_STROKES, AnnotationStore } from '../dist/annotations.js';

const line = (id, y = 0.5) => ({ id, color: '#b4552d', width: 3, points: [[0.1, y], [0.5, y], [0.9, y]] });

test('RP-39 the layer belongs to one screen and starts blank on the next one', () => {
  const store = new AnnotationStore();
  assert.equal(store.draw('p1', line('a')), null, 'nothing to draw on before a screen is known');
  assert.equal(store.reset('p1'), true);
  assert.equal(store.reset('p1'), false, 'the same screen keeps its layer');
  const stroke = store.draw('p1', line('a'));
  assert.equal(stroke.id, 'a');
  assert.equal(store.view().strokes.length, 1);
  assert.equal(store.draw('p2', line('b')), null, 'another screen cannot draw into this layer');
  assert.equal(store.view().producerId, 'p1');
  assert.equal(store.reset('p2'), true, 'a new share');
  assert.equal(store.view().strokes.length, 0, 'the layer is blank for the new screen');
  assert.equal(store.view().producerId, 'p2');
  // erase one stroke by id, clear all
  store.draw('p2', line('c'));
  store.draw('p2', line('d', 0.6));
  assert.equal(store.erase('p2', 'c'), true);
  assert.deepEqual(store.view().strokes.map((s) => s.id), ['d']);
  assert.equal(store.erase('p2', 'c'), false);
  assert.equal(store.erase('p1', 'd'), false, 'another screen cannot erase here');
  assert.equal(store.clear('p1'), false);
  assert.equal(store.clear('p2'), true);
  assert.equal(store.view().strokes.length, 0);
  // bounds: a bad stroke is refused, the cap holds
  assert.equal(store.draw('p2', { color: '#b4552d', width: 3, points: [[0.5, 0.5]] }), null);
  assert.equal(store.draw('p2', { color: '#b4552d', width: 99, points: [[0.1, 0.1], [0.2, 0.2]] }), null);
  for (let i = 0; i < ANNOT_MAX_STROKES + 8; i++) store.draw('p2', line(`s${i}`, 0.1 + (i % 80) / 100));
  assert.equal(store.view().strokes.length, ANNOT_MAX_STROKES);
  assert.equal(store.view().strokes[0].id, 's8', 'the oldest strokes fall off');
  // the layer is memory only
  const src = readFileSync(new URL('../src/annotations.ts', import.meta.url), 'utf8');
  assert.ok(!/store\.save|writeFile|fs\./.test(src), 'annotations are never written to disk');
  assert.ok(!/fetch\s*\(|http\.request/.test(src));
});

test('RP-39 only the peer sharing the screen draws, a new share resets, the layer goes with the screen', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('--- Notes on the shared screen (RP-39)'), src.indexOf('--- Notes on the shared screen (RP-39)') + 2400);
  for (const ev of ["'annot:get'", "'annot:draw'", "'annot:erase'", "'annot:clear'"]) assert.ok(block.includes(ev), `${ev} exists`);
  assert.equal((block.match(/screenProducers\.get\(peer\.id\)/g) ?? []).length, 3, 'draw, erase and clear each require the sender to be sharing');
  assert.equal((block.match(/error: 'not-sharing'/g) ?? []).length, 3);
  assert.ok(block.includes("io.to(roomId).emit('annot', { peerId: peer.id, producerId, strokes: annotationStoreFor(roomId).view().strokes })"), 'the strokes go to the room');
  const produce = src.slice(src.indexOf("socket.on('produce'"), src.indexOf("socket.on('produce'") + 1700);
  assert.ok(produce.includes('annotationStoreFor(roomId).reset(producer.id)'), 'a new screen resets the layer');
  assert.ok(produce.includes("io.to(roomId).emit('annot', { peerId: peer.id, producerId: producer.id, strokes: [] })"));
  const closed = src.slice(src.indexOf("room.on('producer:closed'"), src.indexOf("room.on('producer:closed'") + 700);
  assert.ok(closed.includes('annotationStoreFor(room.id).clear(producerId)'), 'the layer is cleared when the screen stops');
  assert.ok(closed.includes("io.to(room.id).emit('annot', { peerId: peer.id, producerId, strokes: [] })"));
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("layer.className = 'screen-annot'"), 'the notes live on an overlay canvas');
  assert.ok(client.includes("layer.classList.toggle('drawing', mine)"), 'only the sharer can draw on it');
  assert.ok(client.includes("this.socket?.emit('annot:draw', draft)"));
  assert.ok(client.includes("this.socket.emit('annot:erase', { id: hit })"));
  assert.ok(client.includes("this.annotations.delete(id ?? '')"));
  assert.ok(!/track\.applyConstraints|replaceTrack\(/.test(client.slice(client.indexOf('private syncAnnotLayer'), client.indexOf('private annotHit'))), 'the shared source is never modified');
});
