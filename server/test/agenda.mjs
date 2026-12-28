import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AGENDA_MAX_ITEMS, agendaPosition, normalizeAgenda } from '../dist/agenda.js';

test('RP-31 the agenda keeps a bounded list of items with title, presenter and minutes', () => {
  const items = normalizeAgenda([
    { title: '  Khai mạc ', presenter: 'Cô Lan', minutes: 10 },
    { title: 'Báo cáo', presenter: '', minutes: 25 },
  ]);
  assert.deepEqual(items, [
    { id: 'i1', title: 'Khai mạc', presenter: 'Cô Lan', minutes: 10 },
    { id: 'i2', title: 'Báo cáo', presenter: '', minutes: 25 },
  ]);
  assert.equal(normalizeAgenda('nope'), null);
  assert.equal(normalizeAgenda([{ title: '', minutes: 5 }]), null);
  assert.equal(normalizeAgenda([{ title: 'A', minutes: 0 }]), null);
  assert.equal(normalizeAgenda([{ title: 'A', minutes: 601 }]), null);
  assert.equal(normalizeAgenda([{ title: 'A', minutes: 1.5 }]), null);
  assert.equal(normalizeAgenda([{ title: 'A\u0000B', minutes: 5 }]), null);
  assert.equal(normalizeAgenda([{ title: 'x'.repeat(121), minutes: 5 }]), null);
  assert.equal(normalizeAgenda(Array.from({ length: AGENDA_MAX_ITEMS + 1 }, (_, i) => ({ title: `m${i}`, minutes: 1 }))), null);
  assert.deepEqual(normalizeAgenda([]), []);
});

test('RP-31 the running item is derived from elapsed time, never from moving the clock', () => {
  const items = [
    { id: 'a', title: 'Khai mạc', presenter: '', minutes: 10 },
    { id: 'b', title: 'Báo cáo', presenter: '', minutes: 20 },
  ];
  assert.deepEqual(agendaPosition(items, 0), { index: 0, currentId: 'a', offsetMs: 0, startedAtMs: 0 });
  assert.equal(agendaPosition(items, 9 * 60_000 + 59_000).currentId, 'a');
  const atBoundary = agendaPosition(items, 10 * 60_000);
  assert.equal(atBoundary.currentId, 'b');
  assert.equal(atBoundary.offsetMs, 0);
  assert.equal(atBoundary.startedAtMs, 10 * 60_000);
  assert.equal(agendaPosition(items, 30 * 60_000).currentId, null, 'past the end nothing is running');
  assert.equal(agendaPosition(items, 30 * 60_000).index, 2);
  assert.equal(agendaPosition(items, -5000).currentId, 'a', 'a negative elapsed is treated as the start');
  assert.equal(agendaPosition([], 1234).currentId, null);
});

test('RP-31 only the host edits the agenda and the handlers never touch the room clock', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const set = src.slice(src.indexOf("socket.on('agenda:set'"), src.indexOf("socket.on('agenda:set'") + 520);
  assert.ok(set.includes("peer.role !== 'host'"), 'a guest is refused');
  assert.ok(set.includes('normalizeAgenda(data?.items)'), 'the list is validated before saving');
  assert.ok(set.includes('broadcastAgenda()'));
  const block = src.slice(src.indexOf('--- Agenda (RP-31)'), src.indexOf('--- Agenda (RP-31)') + 1800);
  for (const forbidden of ['start(', 'stop(', 'pause(', 'resume(', 'settle(', 'clock.since', 'clock.pause', 'elapsedBaseline']) {
    assert.ok(!block.includes(forbidden), `the agenda block must not call ${forbidden}`);
  }
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("const host = this.selfRole === 'host';"), 'the form follows the role');
  assert.ok(client.includes("if (form) form.classList.toggle('hidden', !host);"), 'a guest gets no edit form');
  assert.ok(client.includes("now.textContent = t('agenda.now');"), 'the running item is marked for everyone');
});
