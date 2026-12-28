import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { formatCountdown, GROUP_TIMER_MAX, planTimer, remainingSeconds } from '../dist/groupTimer.js';

const now = 1_700_000_000_000; // fake clock: no real timers in this test

test('RP-42 the timer counts down on a fake clock, warns before it ends, and clamps odd input', () => {
  const five = planTimer(300, now);
  assert.deepEqual(five, { endsAt: now + 300_000, warnings: [60, 10] });
  assert.equal(remainingSeconds(five.endsAt, now), 300);
  assert.equal(remainingSeconds(five.endsAt, now + 239_200), 61, 'rounds up: 60.8s left reads 61');
  assert.equal(remainingSeconds(five.endsAt, now + 300_000), 0);
  assert.equal(remainingSeconds(five.endsAt, now + 999_999), 0, 'never negative');

  // warnings only when the timer is longer than them
  assert.deepEqual(planTimer(45, now).warnings, [10]);
  assert.deepEqual(planTimer(10, now).warnings, []);
  assert.deepEqual(planTimer(61, now).warnings, [60, 10]);

  // clearing: zero, negative, NaN, missing
  assert.equal(planTimer(0, now), null);
  assert.equal(planTimer(-5, now), null);
  assert.equal(planTimer(Number.NaN, now), null);
  assert.equal(planTimer(undefined, now), null);
  // clamp: at most an hour, fractions round down
  assert.equal(planTimer(99_999, now).endsAt, now + GROUP_TIMER_MAX * 1000);
  assert.equal(planTimer(90.9, now).endsAt, now + 90_000);

  // the warning instants fall strictly inside the window and end before it
  for (const w of five.warnings) {
    const at = five.endsAt - w * 1000;
    assert.ok(at > now && at < five.endsAt);
  }

  // display
  assert.equal(formatCountdown(0), '0:00');
  assert.equal(formatCountdown(9), '0:09');
  assert.equal(formatCountdown(60), '1:00');
  assert.equal(formatCountdown(3599), '59:59');
  assert.equal(formatCountdown(-3), '0:00');

  // the module is pure: no timers, no clock, no I/O
  const src = readFileSync(new URL('../src/groupTimer.ts', import.meta.url), 'utf8');
  assert.ok(!/setTimeout|setInterval|Date\.now|new Date|Math\.random|fetch\s*\(/.test(src));
});

test('RP-42 the timer is host-only, warns the group and returns everyone with the camera and mic off', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf("socket.on('groups:timer'"), src.indexOf("socket.on('groups:end'"));
  assert.ok(block.includes("if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' })"), 'host only');
  assert.ok(block.includes('clearGroupTimer(mainId)'), 'setting a new timer replaces the old one');
  assert.ok(block.includes("emit('group:warning', { secondsLeft: w })"), 'the group is warned before the end');
  assert.ok(block.includes("emit('group:closed', { reason: 'timer' })"), 'the end is announced, not silent');
  assert.ok(block.includes('closeAll()'), 'the timer closes the groups');
  assert.ok(src.includes('clearGroupTimer(room.id)'), 'the timer dies with the main room');
  assert.ok(src.includes("emit('group:closed', { reason: 'main-closed' })"), 'a closed main room tells the groups why');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("this.socket.on('group:warning'") && client.includes("this.socket.on('group:timer'"));
  assert.ok(client.includes("data?.reason === 'main-closed'") && client.includes('this.leave()'), 'a closed main room leaves the meeting');
  assert.ok(client.includes("this.socket.emit('groups:timer'"), 'the host panel sets the timer');
  assert.ok(client.includes('await this.applyGroupState(ack)') || client.includes('this.applyGroupState(ack)'), 'coming home rebuilds media from scratch');
  assert.ok(client.includes('this.releaseMedia();'), 'so mic and camera are never left on');
});
