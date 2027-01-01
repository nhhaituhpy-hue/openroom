// RP-53: daily aggregate usage statistics for the administrator — bandwidth
// and quality, by day, month and department. Nothing is recorded until the
// administrator approves a statistics policy (enabled + retention), and what
// is recorded is aggregate only: no e-mail, name, address, room or recording
// identifier, and a join is counted as a join, never as a unique person.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { store } from './store.js';

export interface StatsPolicy { enabled: boolean; retentionDays: number; revision: string }
export interface Bucket { joins: number; sentBytes: number; receivedBytes: number; rttSamples: number; rttSumMs: number }
interface Stored { days: Record<string, Record<string, Bucket>> }

export const NO_DEPARTMENT = 'none';
export const STATS_POLICY_DEFAULT: StatsPolicy = { enabled: false, retentionDays: 30, revision: 'initial' };

const policyFile = () => path.join(config.dataDir, 'stats-policy.json');
const dataFile = () => path.join(config.dataDir, 'usage-stats.json');

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}
function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const emptyBucket = (): Bucket => ({ joins: 0, sentBytes: 0, receivedBytes: 0, rttSamples: 0, rttSumMs: 0 });

/** UTC day, so a day boundary does not depend on the server's time zone. */
export function dayKey(at = Date.now()): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function readPolicy(): StatsPolicy {
  const raw = readJson<Partial<StatsPolicy>>(policyFile(), {});
  const policy = { ...STATS_POLICY_DEFAULT, ...raw };
  if (typeof policy.enabled !== 'boolean' || !Number.isInteger(policy.retentionDays) || policy.retentionDays < 1 ||
      policy.retentionDays > 365 || typeof policy.revision !== 'string' || !policy.revision) return { ...STATS_POLICY_DEFAULT };
  return policy;
}

export function savePolicy(input: unknown): StatsPolicy {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid');
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).every((k) => ['enabled', 'retentionDays', 'revision'].includes(k))) throw new Error('invalid');
  if (typeof body.enabled !== 'boolean' || !Number.isInteger(body.retentionDays) || (body.retentionDays as number) < 1 ||
      (body.retentionDays as number) > 365) throw new Error('invalid');
  const current = readPolicy();
  if (body.revision !== current.revision) throw new Error('stale');
  const next: StatsPolicy = { enabled: body.enabled, retentionDays: body.retentionDays as number, revision: randomUUID() };
  writeJson(policyFile(), next);
  if (!next.enabled) {
    // Turning the policy off removes what was collected under it.
    try { fs.rmSync(dataFile(), { force: true }); } catch { /* nothing to remove */ }
  }
  return next;
}

function readStore(): Stored {
  const raw = readJson<Stored>(dataFile(), { days: {} });
  if (!raw || typeof raw !== 'object' || !raw.days || typeof raw.days !== 'object') return { days: {} };
  return raw;
}

function bucketFor(store: Stored, day: string, departmentId: string): Bucket {
  store.days[day] ??= {};
  store.days[day][departmentId] ??= emptyBucket();
  return store.days[day][departmentId];
}

/** Count one join. This is a join, not a unique person. */
export function recordJoin(departmentId: string | null | undefined, now = Date.now()): boolean {
  if (!readPolicy().enabled) return false;
  const data = readStore();
  bucketFor(data, dayKey(now), departmentId || NO_DEPARTMENT).joins += 1;
  writeJson(dataFile(), data);
  return true;
}

/** Add measured traffic and an optional round-trip sample. */
export function recordTraffic(departmentId: string | null | undefined,
  delta: { sentBytes?: number; receivedBytes?: number; rttMs?: number | null }, now = Date.now()): boolean {
  if (!readPolicy().enabled) return false;
  const sent = Math.max(0, Math.round(Number(delta.sentBytes) || 0));
  const received = Math.max(0, Math.round(Number(delta.receivedBytes) || 0));
  const rtt = typeof delta.rttMs === 'number' && Number.isFinite(delta.rttMs) && delta.rttMs >= 0 ? delta.rttMs : null;
  if (!sent && !received && rtt === null) return false;
  const data = readStore();
  const bucket = bucketFor(data, dayKey(now), departmentId || NO_DEPARTMENT);
  bucket.sentBytes += sent;
  bucket.receivedBytes += received;
  if (rtt !== null) { bucket.rttSamples += 1; bucket.rttSumMs += rtt; }
  writeJson(dataFile(), data);
  return true;
}

/** Drop days older than the approved retention window. */
export function pruneStats(now = Date.now()): number {
  const policy = readPolicy();
  const data = readStore();
  const cutoff = dayKey(now - policy.retentionDays * 86_400_000);
  let removed = 0;
  for (const day of Object.keys(data.days)) {
    if (day < cutoff) { delete data.days[day]; removed += 1; }
  }
  if (removed) writeJson(dataFile(), data);
  return removed;
}

export interface UsageRow {
  day: string; joins: number; sentBytes: number; receivedBytes: number; rttSamples: number; avgRttMs: number | null;
}
export interface UsageReport {
  range: 'day' | 'month'; from: string; to: string; departmentId: string | null; enabled: boolean;
  coverage: { requestedDays: number; daysWithData: number; samples: number; firstDay: string | null; lastDay: string | null };
  totals: { joins: number; sentBytes: number; receivedBytes: number; rttSamples: number; avgRttMs: number | null };
  rows: UsageRow[];
  departments: { id: string; name: string }[];
  notes: { joinsAreNotUniquePeople: true; units: { bytes: 'bytes'; rtt: 'ms'; day: 'UTC' } };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;

export function usageReport(opts: { range?: unknown; date?: unknown; departmentId?: unknown }, now = Date.now()): UsageReport {
  const range = opts.range === 'month' ? 'month' : opts.range === 'day' ? 'day' : null;
  if (!range) throw new Error('invalid');
  const date = typeof opts.date === 'string' ? opts.date : '';
  if (range === 'day' && !DAY_RE.test(date)) throw new Error('invalid');
  if (range === 'month' && !MONTH_RE.test(date)) throw new Error('invalid');
  const departmentId = typeof opts.departmentId === 'string' && opts.departmentId ? opts.departmentId : null;

  const today = dayKey(now);
  const days: string[] = [];
  if (range === 'day') days.push(date);
  else {
    const [year, month] = date.split('-').map(Number);
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let d = 1; d <= last; d += 1) {
      const day = `${date}-${String(d).padStart(2, '0')}`;
      if (day <= today) days.push(day);
    }
  }
  const data = readStore();
  const rows: UsageRow[] = days.map((day) => {
    const total = emptyBucket();
    for (const [dept, bucket] of Object.entries(data.days[day] ?? {})) {
      if (departmentId && dept !== departmentId) continue;
      total.joins += bucket.joins;
      total.sentBytes += bucket.sentBytes;
      total.receivedBytes += bucket.receivedBytes;
      total.rttSamples += bucket.rttSamples;
      total.rttSumMs += bucket.rttSumMs;
    }
    return { day, joins: total.joins, sentBytes: total.sentBytes, receivedBytes: total.receivedBytes,
      rttSamples: total.rttSamples, avgRttMs: total.rttSamples ? Math.round((total.rttSumMs / total.rttSamples) * 10) / 10 : null };
  });
  const totals = rows.reduce((sum, row) => ({
    joins: sum.joins + row.joins, sentBytes: sum.sentBytes + row.sentBytes, receivedBytes: sum.receivedBytes + row.receivedBytes,
    rttSamples: sum.rttSamples + row.rttSamples,
  }), { joins: 0, sentBytes: 0, receivedBytes: 0, rttSamples: 0 });
  const rttSum = rows.reduce((sum, row) => sum + (row.avgRttMs !== null ? row.avgRttMs * row.rttSamples : 0), 0);
  const withData = rows.filter((row) => row.joins || row.sentBytes || row.receivedBytes || row.rttSamples);
  const departments = (store.data.directory?.departments ?? []).map((d) => ({ id: d.id, name: d.name }));
  return {
    range, from: days[0] ?? date, to: days[days.length - 1] ?? date, departmentId, enabled: readPolicy().enabled,
    coverage: {
      requestedDays: days.length, daysWithData: withData.length, samples: totals.rttSamples,
      firstDay: withData[0]?.day ?? null, lastDay: withData[withData.length - 1]?.day ?? null,
    },
    totals: { ...totals, avgRttMs: totals.rttSamples ? Math.round((rttSum / totals.rttSamples) * 10) / 10 : null },
    rows, departments,
    notes: { joinsAreNotUniquePeople: true, units: { bytes: 'bytes', rtt: 'ms', day: 'UTC' } },
  };
}
