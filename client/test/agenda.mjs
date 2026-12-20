import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as model from '../src/agenda-model.ts';

// Exercise the same local-calendar code across both a clock change and a month boundary.
process.env.TZ = 'America/New_York';
test('local days round-trip strictly, including a 23-hour day and leap day', () => {
  const { parseDay, dayKey, shiftDay, shiftMonth, monthDays } = model;
  for (const bad of [null, '2026-02-29', '2026-11-31', '2025-4-1', '2026-01-01T00:00:00Z']) {
    assert.equal(parseDay(bad), null);
  }
  assert.equal(dayKey(parseDay('2024-02-29')), '2024-02-29');
  const march = parseDay('2026-03-08');
  assert.equal(shiftDay(march, 1) - march, 23 * 3600000);
  assert.equal(dayKey(shiftMonth(parseDay('2026-01-31'), 1)), '2026-02-01');
  assert.equal(dayKey(shiftMonth(parseDay('2026-01-31'), -1)), '2025-12-01');
  const days = monthDays(march);
  assert.equal(days.length, 31);
  assert.equal(dayKey(days.at(-1)), '2026-03-31');
  assert.ok(days.every(day => day.getHours() === 0));
});

test('scheduled rooms and concurrent sessions intersect local days on [start, end)', () => {
  const { parseDay, scheduledRooms, onDay, statusAt, nextBoundary } = model;
  const day = parseDay('2026-04-01');
  const start = day.getTime();
  const rooms = scheduledRooms([
    { roomId: 'now', name: 'Now', scheduledAt: start, durationMinutes: 20 },
    { roomId: 'instant', name: 'Instant' },
    { roomId: 'after', name: 'After', scheduledAt: +new Date(2026, 3, 2) },
    { roomId: 'before', name: 'Before', scheduledAt: start - 3600000 },
    { roomId: 'both', name: 'Both', scheduledAt: start - 60000, inviteCode: 'ignored' },
  ]);
  assert.equal(rooms.length, 4);
  const events = onDay(rooms, day);
  assert.deepEqual(events.map(e => e.name), ['Both', 'Now']);
  assert.equal(events[0].durationMinutes, 60);
  assert.ok(!('inviteCode' in events[0]));
  assert.deepEqual(events.map(e => statusAt(e, start)), ['live', 'live']);
  assert.equal(statusAt(events[1], start - 1), 'upcoming');
  assert.equal(statusAt(events[1], start + 1200000), 'ended');
  assert.equal(nextBoundary(events, start - 1), start);
  assert.equal(nextBoundary(events, start), start + 1200000);
  assert.equal(nextBoundary([], start), +new Date(2026, 3, 2));
});

test('public guide requests one local month anonymously and drops unrelated fields', async () => {
  const { parseDay, fetchSchedule, monthDays } = model;
  const days = monthDays(parseDay('2026-11-05'));
  const now = +days[0];
  const event = { name: 'Lớp', scheduledAt: now - 600000, durationMinutes: 20, audience: 'A', important: true };
  const signal = new AbortController().signal;
  const payload = await fetchSchedule(days, signal, async (url, init) => {
    assert.equal(url, `/api/schedule?from=${now}&to=${+new Date(2026, 11, 1)}`);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.signal, signal);
    return Response.json({ now, events: [{ ...event, roomId: 'private', description: 'private' }] });
  });
  assert.deepEqual(payload, { now, events: [event] });
  await assert.rejects(fetchSchedule(days, signal, async () => Response.json({ now, events: [] }, { status: 500 })));
  await assert.rejects(fetchSchedule(days, signal, async () => Response.json({ now, events: [{}] })));
});

test('a day guide requests its whole date strip across local month boundaries', async () => {
  const first = model.parseDay('2026-03-30');
  const days = model.weekDays(model.parseDay('2026-04-01'));
  await model.fetchSchedule(days, new AbortController().signal, async url => {
    assert.equal(url, `/api/schedule?from=${+first}&to=${+model.parseDay('2026-04-06')}`);
    return Response.json({ now: +first, events: [] });
  });
});

test('monthly guide lists every overlapping event once with both boundaries dated', () => {
  const april = model.parseDay('2026-04-01');
  const last = +model.parseDay('2026-05-01');
  const events = [-60000,0,0,0,last - +april - 60000,last - +april].map((delta,i) => ({
    scheduledAt: +april + delta, name: `Session ${i}`, durationMinutes: 90,
  }));
  assert.deepEqual(model.inMonth(events,april).map(e => e.name),events.slice(0,-1).map(e => e.name));
});

test('day navigation always shows the same Monday through Sunday, including DST and year boundaries', () => {
  const { weekDays, parseDay, dayKey, shiftDay } = model;
  const week = ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03'];
  for (const day of week) assert.deepEqual(weekDays(parseDay(day)).map(dayKey), week);
  for (const sunday of ['2026-03-08', '2026-11-01']) {
    const days = weekDays(parseDay(sunday));
    assert.equal(days[0].getDay(), 1);
    assert.equal(dayKey(days.at(-1)), sunday);
    const next = weekDays(shiftDay(parseDay(sunday), 7));
    assert.equal(+next[0], +shiftDay(days[6], 1));
    assert.equal(+next[0] - +days[0], (sunday === '2026-03-08' ? 167 : 169) * 3600000);
  }
});
