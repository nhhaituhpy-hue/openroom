import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-series-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { runRoomTool } = await import('../dist/agentRooms.js');
const { addDays, monthlyOccurrences } = await import('../dist/scheduleSeries.js');

const live = new Map();
const run = (tool, args = {}) => runRoomTool(tool, args, { getRoom: (id) => live.get(id) });
const day = (n) => addDays(new Date().toISOString().slice(0, 10), n);
const monday = (n) => { let d = day(n); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1); return d; };

beforeEach(() => {
  live.clear();
  Object.assign(store.data.admin, { configured: true, email: 'admin@example.test' });
  store.data.rooms = {};
  store.data.meetings = {};
  store.save();
});

test('RP-25 a weekly series books its own rooms and a retry creates nothing twice', () => {
  const startDay = monday(3);
  const skip = addDays(startDay, 7);
  const args = { seriesId: 'series-abc-123', name: 'Toán 10', weekday: 1, startDay, timeOfDay: '09:00', count: 3, skip: [skip] };
  const first = run('rooms_series_create', args);
  assert.equal(first.created.length, 3);
  assert.equal(first.skipped.length, 0);
  assert.ok(!first.days.includes(skip), 'the skipped day is left out before saving');
  assert.equal(Object.keys(store.data.rooms).length, 3);
  const before = JSON.stringify(store.data.rooms);

  const retry = run('rooms_series_create', args);
  assert.equal(retry.created.length, 0, 'a retry creates nothing');
  assert.equal(retry.skipped.length, 3);
  assert.equal(Object.keys(store.data.rooms).length, 3);
  assert.equal(JSON.stringify(store.data.rooms), before, 'no room was touched');
  for (const room of Object.values(store.data.rooms)) {
    assert.equal(room.seriesId, 'series-abc-123');
    assert.match(room.name, /^Toán 10 · \d{4}-\d{2}-\d{2}$/);
  }
});

test('RP-25 a past day is never booked and bad input is refused', () => {
  const past = run('rooms_series_create', { seriesId: 'series-past-1', name: 'Old', weekday: 1, startDay: monday(-21), timeOfDay: '09:00', count: 2 });
  assert.equal(past.created.length, 0);
  assert.equal(past.skipped.length, 2);
  assert.throws(() => run('rooms_series_create', { seriesId: 'x', name: 'A', weekday: 1, startDay: monday(3), timeOfDay: '09:00', count: 2 }), /invalid-input/);
  assert.throws(() => run('rooms_series_create', { seriesId: 'series-bad-1', name: 'A', weekday: 1, startDay: monday(3), timeOfDay: '25:00', count: 2 }), /invalid-input/);
  assert.throws(() => run('rooms_series_create', { seriesId: 'series-bad-2', name: 'A', weekday: 9, startDay: monday(3), timeOfDay: '09:00', count: 2 }), /invalid-input/);
});

test('RP-25 another series is booked separately without touching the first', () => {
  const startDay = monday(3);
  const a = run('rooms_series_create', { seriesId: 'series-one-1', name: 'Lý', weekday: 1, startDay, timeOfDay: '08:00', count: 2 });
  const snapshot = JSON.stringify(store.data.rooms);
  const b = run('rooms_series_create', { seriesId: 'series-two-2', name: 'Hóa', weekday: 1, startDay, timeOfDay: '08:00', count: 2 });
  assert.equal(a.created.length, 2);
  assert.equal(b.created.length, 2);
  assert.equal(Object.keys(store.data.rooms).length, 4);
  const ids = new Set([...a.created, ...b.created]);
  assert.equal(ids.size, 4);
  const after = JSON.stringify(store.data.rooms);
  for (const id of a.created) {
    const r = Object.values(store.data.rooms).find((x) => x.roomId === id);
    assert.equal(r.seriesId, 'series-one-1', 'the first series keeps its rooms unchanged');
  }
  assert.notEqual(snapshot, after);
});

test('RP-26 one occurrence can move or be cancelled, its siblings are untouched', () => {
  const startDay = monday(4);
  const args = { seriesId: 'series-edit-1', name: 'Văn', weekday: 1, startDay, timeOfDay: '09:00', count: 3 };
  const made = run('rooms_series_create', args);
  assert.equal(made.created.length, 3);
  const snapshot = () => Object.fromEntries(Object.values(store.data.rooms).map((r) => [r.seriesDay, { at: r.scheduledAt, rev: r.scheduleRevision ?? 0 }]));
  const before = snapshot();

  const moved = run('rooms_series_edit', { seriesId: 'series-edit-1', day: made.days[1], action: 'reschedule', timeOfDay: '10:30' });
  assert.equal(moved.action, 'reschedule');
  const after = snapshot();
  assert.equal(after[made.days[1]].at, Date.parse(`${made.days[1]}T10:30:00Z`));
  assert.equal(after[made.days[1]].rev, 1);
  assert.deepEqual(after[made.days[0]], before[made.days[0]], 'the first occurrence is unchanged');
  assert.deepEqual(after[made.days[2]], before[made.days[2]], 'the third occurrence is unchanged');

  const cancelled = run('rooms_series_edit', { seriesId: 'series-edit-1', day: made.days[2], action: 'cancel' });
  assert.equal(cancelled.status, 'cancelled');
  const left = Object.values(store.data.rooms).map((r) => r.seriesDay).sort();
  assert.deepEqual(left, [made.days[0], made.days[1]].sort(), 'only the cancelled occurrence is gone');
  assert.equal(snapshot()[made.days[1]].at, after[made.days[1]].at, 'the moved one stays moved');
});

test('RP-26 a running occurrence is refused and unknown days are not found', () => {
  const startDay = monday(4);
  const made = run('rooms_series_create', { seriesId: 'series-edit-2', name: 'Sử', weekday: 1, startDay, timeOfDay: '09:00', count: 2 });
  const day = made.days[0];
  const room = Object.values(store.data.rooms).find((r) => r.seriesDay === day);
  const meeting = store.data.meetings[room.roomId];
  meeting.clock = { ...(meeting.clock ?? {}), since: Date.now() - 60_000 }; // the room is running now
  assert.throws(() => run('rooms_series_edit', { seriesId: 'series-edit-2', day, action: 'cancel' }), /in-progress/);
  assert.throws(() => run('rooms_series_edit', { seriesId: 'series-edit-2', day, action: 'reschedule', timeOfDay: '11:00' }), /in-progress|in-progress/);
  assert.equal(store.data.rooms[room.inviteCode].scheduledAt, room.scheduledAt, 'the running room keeps its time');
  assert.throws(() => run('rooms_series_edit', { seriesId: 'series-edit-2', day: addDays(startDay, 28), action: 'cancel' }), /not-found/);
  assert.throws(() => run('rooms_series_edit', { seriesId: 'series-edit-2', day, action: 'explode' }), /invalid-input/);
  assert.throws(() => run('rooms_series_edit', { seriesId: 'series-edit-2', day, action: 'reschedule', timeOfDay: '7:00' }), /invalid-input/);
});

test('RP-27 daily and monthly series book the days the rule says', () => {
  const start = addDays(new Date().toISOString().slice(0, 10), 5);
  const daily = run('rooms_series_create', { seriesId: 'series-daily-1', name: 'Ôn', repeat: 'daily', every: 2, startDay: start, timeOfDay: '08:00', count: 3 });
  assert.deepEqual(daily.days, [start, addDays(start, 2), addDays(start, 4)]);
  assert.equal(daily.created.length, 3);

  const monthly = run('rooms_series_create', { seriesId: 'series-month-1', name: 'Họp', repeat: 'monthly', startDay: start, timeOfDay: '08:00', count: 3, dayOfMonth: 31 });
  const expected = monthlyOccurrences({ startDay: start, count: 3, dayOfMonth: 31 });
  assert.deepEqual(monthly.days, expected);
  assert.equal(monthly.created.length, expected.length);
  for (const day of expected) {
    const room = Object.values(store.data.rooms).find((r) => r.seriesId === 'series-month-1' && r.seriesDay === day);
    assert.ok(room, `a room exists for ${day}`);
    assert.equal(new Date(room.scheduledAt).toISOString().slice(10, 16), 'T08:00');
  }
  assert.throws(() => run('rooms_series_create', { seriesId: 'series-bad-rep', name: 'X', repeat: 'yearly', startDay: start, timeOfDay: '08:00', count: 2 }), /invalid-input/);
});
