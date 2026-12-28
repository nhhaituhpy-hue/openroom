import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceRows, presentMs } from '../dist/attendance.js';

const t = (min) => Date.UTC(2027, 0, 4, 9, 0, 0) + min * 60_000;

test('RP-28 two guests with the same name stay two rows and are marked unverified', () => {
  const rows = attendanceRows([
    { id: 'conn-1', name: 'An', role: 'guest', from: t(0), to: t(10) },
    { id: 'conn-2', name: 'An', role: 'guest', from: t(5), to: t(25) },
  ], [], t(30));
  assert.equal(rows.length, 2, 'the display name is never the key');
  assert.deepEqual(rows.map((r) => r.presentMs).sort((a, b) => a - b), [10 * 60_000, 20 * 60_000]);
  assert.ok(rows.every((r) => r.verified === 'connection'));
  assert.ok(rows.every((r) => r.key.startsWith('connection:')));
});

test('RP-28 an account reconnecting is one row with its connections counted', () => {
  const rows = attendanceRows([
    { id: 'conn-1', name: 'Review', role: 'host', email: 'review@example.test', from: t(0), to: t(10) },
    { id: 'conn-2', name: 'Review', role: 'host', email: 'review@example.test', from: t(20), to: t(30) },
  ], [], t(40));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].verified, 'account');
  assert.equal(rows[0].connections, 2);
  assert.equal(rows[0].presentMs, 20 * 60_000, 'the gap between connections is not presence');
  assert.equal(rows[0].firstAt, t(0));
  assert.equal(rows[0].lastAt, t(30));
});

test('RP-28 time inside a break is never counted, an open entry counts up to now', () => {
  assert.equal(presentMs(t(0), t(60), [{ from: t(20), to: t(35) }]), 45 * 60_000);
  assert.equal(presentMs(t(0), t(60), [{ from: t(20), to: t(35) }, { from: t(50), to: t(70) }]), 35 * 60_000, 'a break past the end is clipped');
  assert.equal(presentMs(t(30), t(40), [{ from: t(20), to: t(35) }]), 5 * 60_000, 'a break before the join only removes its overlap');
  assert.equal(presentMs(t(0), t(10), [{ from: t(12), to: t(20) }]), 10 * 60_000, 'a break after the leave changes nothing');
  const rows = attendanceRows([
    { id: 'c1', name: 'An', role: 'guest', from: t(0) },
    { id: 'c2', name: 'Bình', role: 'guest', from: t(0), to: t(30) },
  ], [{ from: t(10), to: t(20) }], t(60));
  const an = rows.find((r) => r.name === 'An');
  const binh = rows.find((r) => r.name === 'Bình');
  assert.equal(an.presentMs, 50 * 60_000, 'open entry counted to now, break removed');
  assert.equal(an.open, true);
  assert.equal(binh.presentMs, 20 * 60_000, 'break removed from the closed entry too');
  assert.equal(binh.open, false);
  assert.equal(presentMs(t(0), t(60), [{ from: t(0), to: t(90) }]), 0, 'never negative');
});
