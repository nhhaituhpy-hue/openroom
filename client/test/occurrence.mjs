import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localParts, sameDay, utcFromLocal } from '../src/occurrence-model.ts';

test('RP-26 one occurrence of a series: local time converts to the UTC day and time the server books, and never crosses the day', () => {
  // 09:30 in Việt Nam (UTC+7) is 02:30 UTC on the same day
  assert.deepEqual(utcFromLocal('2026-01-05', '09:30', 420), { day: '2026-01-05', time: '02:30' });
  // 00:30 local is still the previous UTC day — the dialog must refuse it
  const crossing = utcFromLocal('2026-01-05', '00:30', 420);
  assert.deepEqual(crossing, { day: '2026-01-04', time: '17:30' });
  assert.equal(sameDay(crossing.day, '2026-01-05'), false);
  assert.equal(utcFromLocal('2026-01-05', '07:00', 420).day, '2026-01-05');
  assert.equal(utcFromLocal('2026-01-05', '24:00', 420), null);
  assert.equal(utcFromLocal('05/01/2026', '09:30', 420), null);
  assert.equal(utcFromLocal('2026-01-05', '9:30', 420), null);
  const parts = localParts(Date.UTC(2026, 0, 5, 2, 30));
  assert.match(parts.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(parts.time, /^\d{2}:\d{2}$/);

  const view = readFileSync(new URL('../src/occurrence-view.ts', import.meta.url), 'utf8');
  assert.ok(view.includes("fetch('/api/series/edit'"));
  assert.ok(view.includes("JSON.stringify({ seriesId: current.seriesId, day: current.seriesDay, ...payload })"));
  assert.ok(view.includes("{ action: 'reschedule', timeOfDay: utc.time, durationMinutes: current.duration }"));
  assert.ok(view.includes("{ action: 'cancel' }"));
  assert.ok(view.includes("t('occ.crossesDay')") && view.includes("t('occ.inProgress')") && view.includes("window.confirm(t('occ.cancelConfirm'"));
  assert.ok(view.includes("closest('[data-occurrence]')"));
  const agendaView = readFileSync(new URL('../src/agenda-view.ts', import.meta.url), 'utf8');
  assert.ok(agendaView.includes("one.dataset.occurrence = event.roomId") && agendaView.includes('one.dataset.seriesId = event.seriesId'));
  assert.ok(agendaView.indexOf('event.seriesId && event.seriesDay') > agendaView.indexOf("view.page === 'calendar' && 'roomId' in event"), 'calendar page only');
  const model = readFileSync(new URL('../src/agenda-model.ts', import.meta.url), 'utf8');
  assert.ok(model.includes('seriesId?: string;') && model.includes('...(typeof room.seriesId'));
  const html = readFileSync(new URL('../calendar.html', import.meta.url), 'utf8');
  for (const id of ['occurrence-dialog', 'occ-title', 'occ-time', 'occ-time-example', 'occ-status', 'occ-move', 'occ-cancel', 'occ-close']) assert.ok(html.includes(`id="${id}"`), id);
  const calendar = readFileSync(new URL('../src/agenda-calendar.ts', import.meta.url), 'utf8');
  assert.ok(calendar.includes('initOccurrences(() => void load())'));
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['occ.title', 'occ.crossesDay', 'occ.cancelConfirm', 'occ.inProgress', 'occ.failed']) assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} in both languages`);
});
