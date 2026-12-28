// RP-53: the admin usage view's pure part — no DOM, no network.
export interface UsagePolicy { enabled: boolean; retentionDays: number; revision: string }
export interface UsageRow {
  day: string; joins: number; sentBytes: number; receivedBytes: number; rttSamples: number; avgRttMs: number | null;
}
export interface UsageReport {
  range: 'day' | 'month'; from: string; to: string; departmentId: string | null; enabled: boolean;
  coverage: { requestedDays: number; daysWithData: number; samples: number; firstDay: string | null; lastDay: string | null };
  totals: { joins: number; sentBytes: number; receivedBytes: number; rttSamples: number; avgRttMs: number | null };
  rows: UsageRow[];
  departments: { id: string; name: string }[];
  notes: { joinsAreNotUniquePeople: boolean; units: { bytes: string; rtt: string; day: string } };
}

export const validRetention = (n: number) => Number.isInteger(n) && n >= 1 && n <= 365;

export function readPolicy(data: unknown): UsagePolicy | null {
  if (!data || typeof data !== 'object') return null;
  const p = data as Record<string, unknown>;
  if (typeof p.enabled !== 'boolean' || !validRetention(Number(p.retentionDays)) || typeof p.revision !== 'string' || !p.revision) return null;
  return { enabled: p.enabled, retentionDays: Number(p.retentionDays), revision: p.revision };
}

const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** Anything the server should not have sent is refused rather than shown as
 *  a zero. */
export function readReport(data: unknown): UsageReport | null {
  if (!data || typeof data !== 'object') return null;
  const r = data as Record<string, any>;
  if (r.range !== 'day' && r.range !== 'month') return null;
  if (!Array.isArray(r.rows) || !r.coverage || !r.totals) return null;
  const rows: UsageRow[] = [];
  for (const row of r.rows) {
    const joins = count(row?.joins), sent = count(row?.sentBytes), received = count(row?.receivedBytes), samples = count(row?.rttSamples);
    if (typeof row?.day !== 'string' || joins === null || sent === null || received === null || samples === null) return null;
    rows.push({ day: row.day, joins, sentBytes: sent, receivedBytes: received, rttSamples: samples,
      avgRttMs: typeof row.avgRttMs === 'number' && Number.isFinite(row.avgRttMs) ? row.avgRttMs : null });
  }
  const totals = r.totals;
  const tJoins = count(totals.joins), tSent = count(totals.sentBytes), tReceived = count(totals.receivedBytes), tSamples = count(totals.rttSamples);
  if (tJoins === null || tSent === null || tReceived === null || tSamples === null) return null;
  return {
    range: r.range, from: String(r.from ?? ''), to: String(r.to ?? ''), departmentId: typeof r.departmentId === 'string' ? r.departmentId : null,
    enabled: r.enabled === true,
    coverage: {
      requestedDays: Number(r.coverage.requestedDays) || 0, daysWithData: Number(r.coverage.daysWithData) || 0,
      samples: Number(r.coverage.samples) || 0,
      firstDay: typeof r.coverage.firstDay === 'string' ? r.coverage.firstDay : null,
      lastDay: typeof r.coverage.lastDay === 'string' ? r.coverage.lastDay : null,
    },
    totals: { joins: tJoins, sentBytes: tSent, receivedBytes: tReceived, rttSamples: tSamples,
      avgRttMs: typeof totals.avgRttMs === 'number' && Number.isFinite(totals.avgRttMs) ? totals.avgRttMs : null },
    rows,
    departments: Array.isArray(r.departments) ? r.departments.filter((d: any) => d && typeof d.id === 'string').map((d: any) => ({ id: d.id, name: String(d.name ?? '') })) : [],
    notes: { joinsAreNotUniquePeople: r.notes?.joinsAreNotUniquePeople === true, units: { bytes: 'bytes', rtt: 'ms', day: 'UTC' } },
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function policyRequest(policy: UsagePolicy, enabled: boolean, retention: number) {
  if (!validRetention(retention)) return null;
  return { enabled, retentionDays: retention, revision: policy.revision };
}
