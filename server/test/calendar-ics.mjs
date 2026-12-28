import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildIcs, escapeText, foldLine, icsFileName } from '../dist/calendarIcs.js';

test('RP-24 an .ics for one scheduled room: UTC times, escaped text, folded lines, no invite code or link', () => {
  const start = Date.UTC(2026, 0, 5, 2, 30); // 09:30 in Việt Nam (UTC+7)
  const ics = buildIcs({ roomId: 'abc123', name: 'Lớp 12A1; môn Toán, bài 5', scheduledAt: start, durationMinutes: 45, now: Date.UTC(2026, 0, 1) });
  const lines = ics.split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(ics.trimEnd().split('\r\n').pop(), 'END:VCALENDAR');
  assert.ok(ics.endsWith('\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF line endings only');
  assert.ok(lines.includes('VERSION:2.0') && lines.some((l) => l.startsWith('PRODID:-//OpenRoom')));
  assert.ok(lines.includes('DTSTART:20260105T023000Z'), 'start is UTC');
  assert.ok(lines.includes('DTEND:20260105T031500Z'), 'end is start plus the planned length');
  assert.ok(lines.includes('DTSTAMP:20260101T000000Z'));
  assert.ok(lines.includes('UID:openroom-abc123-1767580200000@openroom'));
  assert.ok(lines.includes('SUMMARY:Lớp 12A1\\; môn Toán\\, bài 5'), 'comma and semicolon escaped');
  assert.equal(escapeText('a\\b\nc'), 'a\\\\b\\nc');
  assert.ok(ics.includes('Thời lượng / Duration: 45 phút'), 'states the planned length in Vietnamese and English');
  // never a credential or a destination
  const wire = ics.toLowerCase();
  for (const banned of ['http', 'invite', '?room', '/?', 'room=', 'http://', 'https://']) assert.ok(!wire.includes(banned), `no ${banned} in the file`);
  // stable identity for the same room and start; a new start is a new event
  const again = buildIcs({ roomId: 'abc123', name: 'x', scheduledAt: start, durationMinutes: 45, now: 0 });
  assert.equal(again.match(/UID:.*\r\n/)[0], ics.match(/UID:.*\r\n/)[0]);
  const moved = buildIcs({ roomId: 'abc123', name: 'x', scheduledAt: start + 3600_000, durationMinutes: 45, now: 0 });
  assert.notEqual(moved.match(/UID:.*\r\n/)[0], ics.match(/UID:.*\r\n/)[0]);

  // folding: every line at most 75 octets, continuation starts with a space
  const long = buildIcs({ roomId: 'r', name: 'A'.repeat(120) + ' Tiếng Việt có dấu', scheduledAt: start, durationMinutes: 30, now: 0 });
  for (const line of long.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line too long: ${line.length}`);
  const joined = long.replace(/\r\n /g, '');
  assert.ok(joined.includes('SUMMARY:' + 'A'.repeat(120)), 'folding keeps the text intact');
  assert.equal(foldLine('short'), 'short');
  assert.ok(foldLine('B'.repeat(80)).split('\r\n')[1].startsWith(' '));
  // multi-byte characters are never split across a fold
  const vi = foldLine('SUMMARY:' + 'ệ'.repeat(60));
  for (const line of vi.split('\r\n')) assert.ok(!line.includes('\uFFFD'));

  // attachment name is safe
  assert.equal(icsFileName('a/b c?', start), 'openroom-2026-01-05-abc.ics');

  // route: host or admin only, 409 when the room has no schedule, no-store attachment
  const src = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const at = src.indexOf("path.endsWith('/calendar.ics')");
  assert.ok(at > 0, 'route exists');
  const route = src.slice(at, at + 1200);
  assert.ok(route.includes("if (!s) return sendJson(res, 401, { error: 'unauthorized' })"));
  assert.ok(route.includes("if (s.role !== 'admin' && !canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' })"));
  assert.ok(route.includes("error: 'not-scheduled'"));
  assert.ok(route.includes("'Content-Type': 'text/calendar; charset=utf-8'"));
  assert.ok(route.includes("'Cache-Control': 'no-store'"));
  assert.ok(route.includes('attachment; filename='));
  // the calendar view links it for its own rows only
  const view = fs.readFileSync(new URL('../../client/src/agenda-view.ts', import.meta.url), 'utf8');
  assert.ok(view.includes('/api/rooms/${encodeURIComponent(event.roomId)}/calendar.ics'));
  assert.ok(view.includes("tr('ics')") && view.includes('ics: [\'Add to calendar (.ics)\', \'Thêm vào lịch (.ics)\']'));
  assert.ok(view.indexOf("tr('ics')") > view.indexOf("view.page === 'calendar' && 'roomId' in event"), 'only on the calendar page');
});
