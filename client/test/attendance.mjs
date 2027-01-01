import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatPresence, readAttendance } from '../src/attendance-model.ts';

test('RP-28/29 the attendance dialog reads rows by identity, shows the verified level, and links the .xlsx of the same room', () => {
  const report = readAttendance({ roomId: 'r1', rows: [
    { key: 'account:a@example.test', name: 'Cô Lan', role: 'host', verified: 'account', presentMs: 3_725_000, connections: 2, firstAt: 1, lastAt: 2, open: true },
    { key: 'connection:s1', name: 'An', role: 'guest', verified: 'connection', presentMs: 59_999, connections: 1, firstAt: 1, lastAt: 2, open: false },
    { key: 'connection:s2', name: 'An', role: 'guest', verified: 'connection', presentMs: -5, connections: 0 },
    null, { key: 'x' },
  ] });
  assert.equal(report.rows.length, 3, 'two guests with the same name stay two rows');
  assert.equal(report.account, 1);
  assert.equal(report.connection, 2);
  assert.equal(report.rows[2].presentMs, 0, 'never negative');
  assert.equal(report.rows[2].connections, 1);
  assert.equal(formatPresence(3_725_000), '62:05');
  assert.equal(formatPresence(59_999), '0:59', 'not rounded up');
  assert.equal(formatPresence(0), '0:00');
  for (const bad of [null, {}, { roomId: 'r' }, { roomId: 'r', rows: 'x' }]) assert.equal(readAttendance(bad), null);

  const view = readFileSync(new URL('../src/attendance-view.ts', import.meta.url), 'utf8');
  assert.ok(view.includes("closest('[data-attendance]')"));
  assert.ok(view.includes('/attendance`') && view.includes("headers: { 'X-OpenRoom': '1' }"));
  assert.ok(view.includes("download.setAttribute('href', `/api/rooms/${encodeURIComponent(report.roomId)}/attendance.xlsx`)"));
  assert.ok(view.includes("t(row.verified === 'account' ? 'attend.account' : 'attend.connection')"));
  assert.ok(view.includes('formatPresence(row.presentMs)') && view.includes('row.connections'));
  assert.ok(view.includes('td.textContent = value'), 'cells are written as text, never markup');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['attendance-dialog', 'attend-title', 'attend-meta', 'attend-rows', 'attend-empty', 'attend-download', 'attend-close']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('id="attend-download" class="ghost compact" download'));
  const admin = readFileSync(new URL('../src/admin.ts', import.meta.url), 'utf8');
  assert.ok(admin.includes('data-attendance="${esc(r.roomId)}"') && admin.includes('initAttendance()'));
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['attend.button', 'attend.note', 'attend.download', 'attend.connection']) assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} in both languages`);
});
