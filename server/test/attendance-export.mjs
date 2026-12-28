import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { attendanceSheet, safeFileName } from '../dist/attendance-export.js';
import { safeCell, sheetToXlsx } from '../dist/xlsx.js';

const t = (min) => Date.UTC(2027, 0, 4, 9, 0, 0) + min * 60_000;

test('RP-29 the workbook has the right rows and a name can never become a formula', () => {
  const { fileName, buffer } = attendanceSheet('Toán 10', [
    { id: 'c1', name: '=HYPERLINK("http://evil","click")', role: 'guest', from: t(0), to: t(10) },
    { id: 'c2', name: 'An', role: 'guest', from: t(0), to: t(5) },
    { id: 'c3', name: 'Review', role: 'host', email: 'review@example.test', from: t(0), to: t(20) },
  ], [{ from: t(5), to: t(8) }], t(30));
  assert.equal(fileName, 'Toan-10-attendance.xlsx', 'the file name is plain ASCII and safe');
  assert.equal(safeFileName('../../etc/passwd'), 'etc-passwd');
  assert.equal(safeFileName('***'), 'room');
  assert.equal(buffer.subarray(0, 2).toString(), 'PK', 'it is a zip container');
  const xml = buffer.toString('utf8');
  assert.ok(xml.includes('xl/worksheets/sheet1.xml'));
  assert.ok(xml.includes('<t xml:space="preserve">\'=HYPERLINK'), 'the formula is stored as quoted text');
  assert.ok(!xml.includes('<f>'), 'no cell is written as a formula');
  assert.ok(xml.includes('>An<') && xml.includes('>Review<'));
  // Header + three rows, and only those.
  assert.equal((xml.match(/<row /g) ?? []).length, 4);
  // The 3-minute break (5..8) is removed: 10 - 3 = 7.0 for the first guest,
  // 20 - 3 = 17.0 for the host, and An left at 5 so nothing is removed from 5.0.
  assert.ok(xml.includes('>7.0<') && xml.includes('>17.0<') && xml.includes('>5.0<'), 'break time is excluded from the exported minutes');
});

test('RP-29 the sheet keeps one room only and the route is host-guarded', () => {
  const one = attendanceSheet('Lý', [{ id: 'a', name: 'An', role: 'guest', from: t(0), to: t(10) }], [], t(20)).buffer.toString('utf8');
  assert.ok(one.includes('>An<'));
  assert.ok(!one.includes('Review'), 'rows of another room are not in this file');
  const src = readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const route = src.slice(src.indexOf("path.endsWith('/attendance.xlsx')") - 90, src.indexOf("path.endsWith('/attendance.xlsx')") + 900);
  assert.ok(route.includes("if (!s) return sendJson(res, 401"), 'needs a session');
  assert.ok(route.includes('if (!canHost(s, room)) return sendJson(res, 403'), 'only the host of that room');
  assert.ok(route.includes('Object.values(store.data.rooms).find((r) => r.roomId === roomId)'), 'looks up exactly the asked room');
  assert.ok(route.includes('attachment; filename='), 'sent as a download');
  assert.ok(route.includes("'Cache-Control': 'no-store'"));
  assert.ok(sheetToXlsx('A', [['x']]).toString('utf8').includes('>x<'));
  assert.equal(safeCell('=1+1'), "'=1+1");
  assert.equal(safeCell('@cmd'), "'@cmd");
  assert.equal(safeCell('+34'), "'+34");
  assert.equal(safeCell('An\u0000B'), 'An B', 'control characters are removed');
});
