// RP-24: one scheduled room as an .ics file. Times are UTC (Z) so every
// calendar app shows the right local time; the text is the room name and the
// planned length only — no invite code, no guest link, no address.

export interface IcsRoom { roomId: string; name: string; scheduledAt: number; durationMinutes: number; now?: number }

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and newlines. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** RFC 5545 line folding at 75 octets, continuation lines start with a space. */
export function foldLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // do not split a multi-byte character
    while (end < bytes.length && end > start && (bytes[end] & 0xc0) === 0x80) end -= 1;
    parts.push((start === 0 ? '' : ' ') + bytes.subarray(start, end).toString('utf8'));
    start = end;
    limit = 74;
  }
  return parts.join('\r\n');
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

export function buildIcs(room: IcsRoom): string {
  const start = room.scheduledAt;
  const end = start + Math.max(1, room.durationMinutes) * 60_000;
  const now = room.now ?? Date.now();
  const uid = `openroom-${room.roomId}-${start}@openroom`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OpenRoom//OpenRoom//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${escapeText(room.name)}`,
    `DESCRIPTION:${escapeText(`OpenRoom · Thời lượng / Duration: ${Math.max(1, room.durationMinutes)} phút (minutes)`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** A safe attachment name: ASCII letters, digits, dash, underscore only. */
export function icsFileName(roomId: string, scheduledAt: number): string {
  const day = new Date(scheduledAt).toISOString().slice(0, 10);
  const safe = roomId.replace(/[^A-Za-z0-9_-]/g, '');
  return `openroom-${day}-${safe}.ics`;
}
