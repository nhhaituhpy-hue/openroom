// RP-28/29: the attendance report shown in the admin dialog. Pure — no DOM,
// no network. Rows come from the server keyed by an identity (account or
// connection), never by a display name; a verified level is always shown.
export interface AttendanceRow {
  key: string; name: string; role: string; verified: 'account' | 'connection';
  presentMs: number; connections: number; firstAt: number; lastAt: number; open: boolean;
}
export interface AttendanceReport { roomId: string; rows: AttendanceRow[]; account: number; connection: number }

export function readAttendance(data: unknown): AttendanceReport | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.roomId !== 'string' || !Array.isArray(d.rows)) return null;
  const rows: AttendanceRow[] = [];
  for (const item of d.rows) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    if (typeof r.key !== 'string' || typeof r.name !== 'string') continue;
    if (typeof r.presentMs !== 'number' || !Number.isFinite(r.presentMs)) continue;
    rows.push({
      key: r.key, name: r.name, role: typeof r.role === 'string' ? r.role : '',
      verified: r.verified === 'account' ? 'account' : 'connection',
      presentMs: Math.max(0, r.presentMs),
      connections: typeof r.connections === 'number' && r.connections > 0 ? r.connections : 1,
      firstAt: typeof r.firstAt === 'number' ? r.firstAt : 0,
      lastAt: typeof r.lastAt === 'number' ? r.lastAt : 0,
      open: r.open === true,
    });
  }
  const account = rows.filter((r) => r.verified === 'account').length;
  return { roomId: d.roomId, rows, account, connection: rows.length - account };
}

/** Whole minutes and seconds, e.g. 12:05 — never rounded up to a minute. */
export function formatPresence(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
