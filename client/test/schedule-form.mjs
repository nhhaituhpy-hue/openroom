import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleDraft, scheduleRequest } from '../src/schedule-form.ts';

const now = new Date(2030, 0, 2, 10, 20).getTime();
const draft = { ...scheduleDraft(now), name: '  Họp nhóm  ', audience: '  Tổ 1 ', important: true,
  description: '  Notes\nfor hosts  ', publicSchedule: true };

test('local draft defaults; host scheduling is private and only admins opt in', () => {
  assert.equal(scheduleDraft(now).publicSchedule, false);
  assert.equal(scheduleDraft(now).important, false);
  const body = { name: 'Họp nhóm', scheduledAt: new Date(2030, 0, 2, 11).getTime(), durationMinutes: 60,
    description: 'Notes\nfor hosts', audience: 'Tổ 1', important: true, publicSchedule: false };
  assert.deepEqual(scheduleRequest(draft, { now, admin: false }), { body });
  assert.deepEqual(scheduleRequest(draft, { now, admin: true }), { body: { ...body, publicSchedule: true } });
});

const check = (changes, options = {}) => scheduleRequest({ ...draft, ...changes }, { now, admin: true, ...options });
test('reject invalid inputs beside their fields without truncating or coercing them', () => {
  for (const [field, values] of Object.entries({
    name: [' ', 'x'.repeat(121), 'x\ty', '\nx'], audience: ['x'.repeat(161), 'x\ny', 'x\u2028y', '\tx'],
    description: ['x'.repeat(501), ' ' + 'x'.repeat(500), 'x\ry', 'x\u0085', 'x\0y'], duration: ['', '-1', '0', '1.5', '1441', '1e2'],
    date: ['', '2030-02-29', '2030-01-01'], time: ['', '25:00', '10:20'],
  })) {
    for (const value of values) {
      const result = check({ [field]: value });
      assert.ok(result.errors?.[field], field);
      assert.equal(result.body, undefined);
    }
  }
  for (const duration of ['1', '1440']) {
    assert.equal(check({ duration, name: 'x'.repeat(120), audience: 'x'.repeat(160), description: 'x'.repeat(500) }).body.durationMinutes, +duration);
  }
});

test('public title and audience reject links, addresses and invite data; protected key stays out of every field', () => {
  const known = ['test', 'code'].join('');
  for (const field of ['name', 'audience']) {
    for (const value of ['x@y', 'https://example.org', 'www.example.org', '//example.org', 'example.org/path',
      'mailto:test', 'openroom:room', '127.0.0.1', '%3finvite', '?invite=', '/?INVITE=', 'meet ?room=', 'See ' + known.toUpperCase(), 'key=…']) {
      assert.equal(check({ [field]: value }, { privateValues: [known] }).errors?.[field], 'invalid-public-text');
      assert.equal(check({ [field]: value, publicSchedule: false }).body[field], value);
    }
  }
  assert.ok(check({ description: 'See example.org' }).body);
  for (const field of ['name', 'audience', 'description']) {
    // A pasted media key must still be rejected after the protection toggle is cleared.
    const looksLikeKey = 'K'.repeat(43) + '=';
    assert.equal(check({ [field]: looksLikeKey, publicSchedule: false }).errors?.[field], 'private-key');
    const secret = 'fixture only';
    assert.equal(check({ [field]: 'note ' + secret, publicSchedule: false }, { secret }).errors?.[field], 'private-key');
  }
});

test('edits take the revision only from the loaded room; creates omit it', () => {
  const room = { roomId: 'test', name: 'Class', scheduledAt: now, scheduleRevision: 7 };
  assert.equal(check({ scheduleRevision: 0 }, { room }).body.scheduleRevision, 7);
  assert.ok(!('scheduleRevision' in check({ scheduleRevision: 7 }).body));
});

test('editing round-trips the original instant exactly; rescheduling needs a future time before expiry', () => {
  const scheduledAt = now - 123456;
  const room = { roomId: 'test', scheduledAt, inviteExpiresAt: now + 3600000, name: 'Team', description: 'one\ntwo',
    durationMinutes: 15, important: true, audience: 'Leads', publicSchedule: true, waitingRoom: true, e2ee: 'fixture' };
  const edit = scheduleDraft(now, room);
  const submit = delta => check({ ...edit, ...delta }, { room });
  assert.deepEqual(submit({ name: 'Group' }).body, { name: 'Group', scheduledAt, scheduleRevision: 0, description: room.description,
    durationMinutes: 15, important: true, audience: 'Leads', publicSchedule: true });
  assert.equal(submit({ time: '10:00' }).errors.time, 'past');
  assert.equal(submit({ time: '11:20' }).errors.time, 'invalid-expiry');
  assert.equal(submit({ time: '11:19' }).body.scheduledAt, room.inviteExpiresAt - 60000);
});

test('calendar day is local; invalid civil dates never silently become a different day', () => {
  assert.equal(scheduleDraft(now, undefined, '2030-11-03').date, '2030-11-03');
  assert.equal(scheduleDraft(now, undefined, '2030-02-31').date, '');
  assert.equal(scheduleDraft(now, undefined, 'invalid').date, '');
});

test('one create/edit dialog keeps private controls separate, named and described', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../home.html', import.meta.url), 'utf8');
  const form = html.match(/<dialog id="schedule-dialog"[^>]*>[\s\S]*?<\/dialog>/)?.[0];
  assert.ok(form?.includes('aria-labelledby="sched-title"'));
  assert.ok(form.includes('<form id="sched-form"'));
  for (const key of ['name', 'date', 'time', 'duration', 'audience', 'important', 'public', 'desc', 'wait', 'e2ee', 'key']) {
    const id = `sched-${key}`;
    assert.ok(form.includes(`for="${id}"`), id);
    assert.ok(form.includes(`id="${id}-hint"`), id);
    const tag = form.match(new RegExp(`<(?:input|textarea) [^>]*id="${id}"[^>]*>`))?.[0];
    assert.ok(tag?.includes(`aria-describedby="${id}-hint"`), id);
    if (key === 'key') assert.ok(tag.includes('readonly') && !tag.includes(' name='));
  }
  assert.ok(html.includes('href="/calendar"'));
});
