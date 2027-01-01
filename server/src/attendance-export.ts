// RP-29: the attendance report as an .xlsx file. Only the rows of the one room
// that was asked for are written; the file name is built from the room name
// with everything but plain characters replaced.
import { attendanceRows, type AttendanceEntry, type Break } from './attendance.js';
import { sheetToXlsx } from './xlsx.js';

export const ATTENDANCE_HEADER = [
  'Name', 'Role', 'Verified', 'Connections', 'Present (min)', 'First joined', 'Last seen', 'Still in room',
];

export function safeFileName(name: string): string {
  const base = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return base || 'room';
}

export function attendanceSheet(roomName: string, entries: AttendanceEntry[], breaks: Break[], now = Date.now()) {
  const rows = attendanceRows(entries, breaks, now).map((r) => [
    r.name, r.role, r.verified, String(r.connections),
    (r.presentMs / 60_000).toFixed(1),
    new Date(r.firstAt).toISOString(), new Date(r.lastAt).toISOString(), r.open ? 'yes' : 'no',
  ]);
  return {
    fileName: `${safeFileName(roomName)}-attendance.xlsx`,
    buffer: sheetToXlsx('Attendance', [ATTENDANCE_HEADER, ...rows]),
  };
}
