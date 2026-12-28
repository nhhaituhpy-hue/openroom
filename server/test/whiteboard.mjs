import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BOARD_MAX_POINTS, BOARD_MAX_STROKES, BoardStore, normalizeStroke } from '../dist/whiteboard.js';

test('RP-36 a stroke is bounded, normalised and keeps only offered colours', () => {
  const stroke = normalizeStroke({ color: '#b4552d', width: 4, points: [[0.1, 0.2], [1.4, -0.3]] });
  assert.deepEqual(stroke.points, [[0.1, 0.2], [1, 0]], 'points are clamped to the board');
  assert.equal(stroke.color, '#b4552d');
  assert.equal(stroke.width, 4);
  assert.equal(normalizeStroke({ color: 'red', width: 4, points: [[0, 0], [1, 1]] }).color, '#1f1a17', 'an unknown colour falls back');
  assert.equal(normalizeStroke({ color: 'javascript:x', width: 4, points: [[0, 0], [1, 1]] }).color, '#1f1a17');
  assert.equal(normalizeStroke({ width: 4, points: [[0, 0]] }), null, 'one point is not a stroke');
  assert.equal(normalizeStroke({ width: 4, points: Array.from({ length: BOARD_MAX_POINTS + 1 }, () => [0.5, 0.5]) }), null);
  assert.equal(normalizeStroke({ width: 0, points: [[0, 0], [1, 1]] }), null);
  assert.equal(normalizeStroke({ width: 33, points: [[0, 0], [1, 1]] }), null);
  assert.equal(normalizeStroke({ width: 4, points: [[Number.NaN, 0], [1, 1]] }), null);
  assert.equal(normalizeStroke({ width: 4, points: [[0, 0], [1]] }), null);
  assert.equal(normalizeStroke('nope'), null);
});

test('RP-36 a board is capped, cleared whole, and each room has its own', () => {
  const a = new BoardStore();
  const b = new BoardStore();
  for (let i = 0; i < BOARD_MAX_STROKES + 5; i++) a.draw({ width: 2, points: [[0, 0], [0.5, 0.5]] });
  assert.equal(a.view().strokes.length, BOARD_MAX_STROKES, 'the oldest strokes fall off the top');
  assert.equal(b.view().strokes.length, 0, 'another room is untouched');
  a.clear();
  assert.equal(a.view().strokes.length, 0);
  assert.equal(a.view().images.length, 0);
  assert.equal(b.view().strokes.length, 0);
  a.draw({ width: 2, points: [[0, 0], [1, 1]] });
  b.draw({ width: 2, points: [[0, 0], [1, 1]] });
  assert.notEqual(a.view().strokes, b.view().strokes);

  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const start = src.indexOf('--- Whiteboard (RP-36)');
  const block = src.slice(start, start + 1400);
  assert.ok(block.includes("socket.on('board:get'"), 'a newcomer can ask for the board');
  assert.equal((block.match(/peer\.role !== 'host'/g) ?? []).length, 2, 'draw and clear are host-only');
  assert.ok(block.includes('boardStoreFor(roomId).view()'), 'the board is per room');
  assert.ok(block.includes('sfu.getRoom(roomId)?.listPeers()'), 'only joined peers of that room get it');
  assert.ok(!block.includes('store.save'), 'the whiteboard is not written to disk');
});
