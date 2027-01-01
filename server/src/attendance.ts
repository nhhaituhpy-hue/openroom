// RP-28: attendance from what the server is allowed to know. A row is keyed by
// an identity, never by a display name: an account (email) keeps one row
// across reconnects, while a guest connection is its own row even when two
// guests picked the same name. Time inside a host's break is never counted.
export interface AttendanceEntry {
  id: string;          // socket / connection id
  name: string;
  role: string;
  email?: string;      // present for a signed-in account, absent for a guest
  from: number;
  to?: number;         // absent while the connection is still open
}

export interface Break {
  from: number;
  to?: number;         // absent while the break is still running
}

export type Verified = 'account' | 'connection';

export interface AttendanceRow {
  key: string;
  name: string;
  role: string;
  verified: Verified;
  presentMs: number;
  connections: number;
  firstAt: number;
  lastAt: number;
  open: boolean;
}

const overlap = (a: number, b: number, from: number, to: number): number =>
  Math.max(0, Math.min(b, to) - Math.max(a, from));

export function presentMs(from: number, to: number, breaks: Break[]): number {
  let total = Math.max(0, to - from);
  for (const b of breaks) {
    const end = b.to ?? to;
    if (b.from < to && end > from) total -= overlap(from, to, b.from, end);
  }
  return Math.max(0, total);
}

export function attendanceRows(entries: AttendanceEntry[], breaks: Break[], now = Date.now()): AttendanceRow[] {
  const rows = new Map<string, AttendanceRow>();
  for (const e of entries) {
    const key = e.email ? `account:${e.email}` : `connection:${e.id}`;
    const to = e.to ?? now;
    const span = presentMs(e.from, Math.max(e.from, to), breaks);
    const row = rows.get(key);
    if (!row) {
      rows.set(key, {
        key, name: e.name, role: e.role, verified: e.email ? 'account' : 'connection',
        presentMs: span, connections: 1, firstAt: e.from, lastAt: to, open: e.to === undefined,
      });
      continue;
    }
    row.presentMs += span;
    row.connections += 1;
    row.firstAt = Math.min(row.firstAt, e.from);
    row.lastAt = Math.max(row.lastAt, to);
    row.name = e.name;                 // the latest name the person used
    row.open = row.open || e.to === undefined;
  }
  return [...rows.values()].sort((a, b) => b.presentMs - a.presentMs || a.firstAt - b.firstAt);
}
