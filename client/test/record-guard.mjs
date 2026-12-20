import assert from 'node:assert/strict';
import test from 'node:test';

import { guardClock, RecordingGuard } from '../src/record-guard.ts';
import { guardMessage } from '../src/record-guard-strings.ts';

function guard() {
  return new RecordingGuard(12 * 60 * minute, 0);
}

const minute = 60_000;

test('solo start: warn in the last five minutes; a stale click cannot restart capture', () => {
  const run = guard();
  run.start(1000, false);
  assert.equal(run.check(1000 + 115 * minute - 1).warning, undefined);
  assert.equal(run.check(1000 + 115 * minute).warning, 'duration');
  assert.equal(run.check(1000 + 115 * minute).remainingMs, 5 * minute);
  assert.equal(run.check(1000 + 120 * minute - 1).stop, undefined);
  run.extend(1000 + 120 * minute, 'duration');
  assert.equal(run.check(1000 + 120 * minute).stop, 'duration');
  run.clear();
  assert.equal(run.check(1000 + 120 * minute).stop, undefined);
});

test('extension is deliberate, only inside the warning, and lasts two hours from that click', () => {
  const run = guard();
  run.start(0, false);
  run.extend(114 * minute, 'duration');
  assert.equal(run.check(115 * minute).warning, 'duration');
  run.extend(117 * minute, 'duration');
  assert.equal(run.check(120 * minute).warning, undefined);
  assert.equal(run.check(232 * minute).warning, 'duration');
  assert.equal(run.check(237 * minute).stop, 'duration');
});

test('last guest departure counts down immediately; staying alone re-arms without resetting the two-hour limit', () => {
  const run = guard();
  run.start(0, true);
  assert.equal(run.check(100 * minute, false).warning, 'empty');
  assert.equal(run.check(101 * minute, false).remainingMs, 9 * minute);
  run.extend(107 * minute, 'empty');
  assert.equal(run.check(110 * minute, false).remainingMs, 7 * minute);
  run.extend(114 * minute, 'empty');
  assert.equal(run.check(115 * minute, false).warning, 'duration');
  assert.equal(run.check(120 * minute, false).stop, 'duration');
});

test('a returning guest cancels an empty countdown, but not one already elapsed during sleep', () => {
  const run = guard();
  run.start(0, false);
  assert.equal(run.check(minute, false).warning, undefined);
  run.check(2 * minute, true);
  assert.equal(run.check(3 * minute, false).warning, 'empty');
  assert.equal(run.check(12 * minute, true).warning, undefined);
  assert.equal(run.check(14 * minute, false).remainingMs, 10 * minute);
  assert.equal(run.check(24 * minute, true).stop, 'empty');
  run.clear();
  run.start(25 * minute, false);
  assert.equal(run.check(36 * minute, false).warning, undefined);
});

test('server lifetime is measured from join; expiry warning is non-extendable and leaves upload time', () => {
  const run = new RecordingGuard(15 * minute, 1000);
  run.start(1000 + 7 * minute, true);
  assert.equal(run.check(1000 + 8 * minute).warning, undefined);
  const warning = run.check(1000 + 9 * minute, false);
  assert.equal(warning.warning, 'session');
  assert.equal(warning.remainingMs, 270_000);
  run.extend(1000 + 10 * minute, 'empty');
  run.extend(1000 + 10 * minute, 'duration');
  assert.equal(run.check(1000 + 15 * minute - 90_001).stop, undefined);
  assert.equal(run.check(1000 + 15 * minute - 90_000).stop, 'session');
  run.clear();
  assert.equal(run.check(1000 + 14 * minute).stop, undefined);
  assert.equal(run.check(1000 + 14 * minute).sessionMs, minute);
  assert.equal(run.canStart(1000 + 14 * minute), false);
});

test('block a near-expiry start even before capture, and never assume a fresh login for missing TTL', () => {
  for (const ttl of [undefined, null, NaN, Infinity, '900000', -1, 0, 90_001, 120_000]) {
    const run = new RecordingGuard(ttl, 1000);
    assert.equal(run.canStart(1000), false, `unexpected TTL: ${ttl}`);
    assert.equal(run.start(1000, true), false);
  }
  const run = new RecordingGuard(121_000, 0);
  assert.equal(run.canStart(999), true);
  assert.equal(run.canStart(1000), false);
});

test('sleep advances guard time even when monotonic time stalls; a clock setback cannot undo it', () => {
  const now = guardClock(1_000, 100);
  assert.equal(now(1_200, 300), 200);
  assert.equal(now(1_200 + 120 * minute, 300), 200 + 120 * minute);
  assert.equal(now(1_200, 600), 500 + 120 * minute);
  assert.equal(now(500, 1_000), 900 + 120 * minute);
});

test('English and Vietnamese warnings name the deadline, expose only the relevant action and round up seconds', () => {
  for (const [language, duration, empty, login] of [
    ['en', /2 hours/, /10 min/, /sign-in/i],
    ['vi', /2 giờ/, /10 phút/, /đăng nhập/i],
  ]) {
    const limit = guardMessage(language, { warning: 'duration', remainingMs: 299_001 });
    assert.match(limit.action, duration);
    assert.equal(limit.time, '05:00');
    const alone = guardMessage(language, { warning: 'empty', remainingMs: 600_000 });
    assert.match(alone.action, empty);
    assert.equal(alone.time, '10:00');
    const expiry = guardMessage(language, { warning: 'session', remainingMs: 1, sessionMs: 90_001 });
    assert.match(expiry.label, login);
    assert.equal(expiry.time, '00:01');
    assert.equal(expiry.action, undefined);
    assert.match(guardMessage(language, { sessionMs: 60_000 }).label, login);
    assert.equal(guardMessage(language, {}), undefined);
  }
});

test('repeated sub-millisecond sampling jitter does not compound into early stops', () => {
  const now = guardClock(0, 0);
  for (let ms = 1; ms < 100_000; ms++) now(ms, ms + (ms % 2 ? 0.2 : 0));
  assert.ok(Math.abs(now(100_000, 100_000) - 100_000) < 1);
});

test('a stricter deadline must not hide the login warning or mask the earliest stop after sleep', () => {
  const run = new RecordingGuard(123 * minute, 0);
  run.start(0, true);
  const overlap = run.check(117 * minute, false);
  assert.equal(overlap.warning, 'duration');
  assert.match(guardMessage('en', overlap).label, /sign-in/i);
  assert.match(guardMessage('vi', overlap).label, /đăng nhập/i);
  assert.equal(run.check(130 * minute).stop, 'duration');
});

test('when another cutoff is less than ten minutes away, still show the impending stop on last departure', () => {
  const run = guard();
  run.start(0, true);
  const warning = run.check(112 * minute, false);
  assert.equal(warning.warning, 'duration');
  assert.equal(warning.remainingMs, 8 * minute);
  run.extend(113 * minute, 'duration');
  assert.equal(run.check(113 * minute).remainingMs, 9 * minute);
  assert.equal(run.check(122 * minute).stop, 'empty');
});

test('if the earlier limit is extended, the outstanding empty-room deadline is still visible and explained', () => {
  const run = guard();
  run.start(0, true);
  const combined = run.check(118 * minute, false);
  assert.match(guardMessage('en', combined).label, /guests/);
  assert.match(guardMessage('vi', combined).label, /khách/);
  run.extend(119 * minute, 'duration');
  const alone = run.check(120 * minute);
  assert.equal(alone.warning, 'empty');
  assert.equal(alone.remainingMs, 8 * minute);
});
