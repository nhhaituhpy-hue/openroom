// RP-51: the admin storage view's pure part — no DOM, no network.
export type StorageReport =
  | { ok: true; totalBytes: number; freeBytes: number; usedBytes: number; freePercent: number;
      recordingsBytes: number; recordingsFiles: number; level: 'ok' | 'low' | 'critical' }
  | { ok: false; reason: 'unmeasured' };

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  const rounded = value >= 100 || unit === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${rounded} ${units[unit]}`;
}

/** Accepts only what the server is allowed to report; anything else is
 *  treated as unmeasured, never as enough room. */
export function readStorageReport(data: unknown): StorageReport {
  if (!data || typeof data !== 'object') return { ok: false, reason: 'unmeasured' };
  const r = data as Record<string, unknown>;
  if (r.ok !== true) return { ok: false, reason: 'unmeasured' };
  const numbers = [r.totalBytes, r.freeBytes, r.usedBytes, r.recordingsBytes, r.recordingsFiles].map(Number);
  if (numbers.some((n) => !Number.isFinite(n) || n < 0) || Number(r.totalBytes) <= 0 || Number(r.freeBytes) > Number(r.totalBytes)) {
    return { ok: false, reason: 'unmeasured' };
  }
  const level = r.level === 'critical' || r.level === 'low' ? r.level : r.level === 'ok' ? 'ok' : null;
  if (!level) return { ok: false, reason: 'unmeasured' };
  return {
    ok: true, totalBytes: Number(r.totalBytes), freeBytes: Number(r.freeBytes), usedBytes: Number(r.usedBytes),
    freePercent: Number.isFinite(Number(r.freePercent)) ? Number(r.freePercent) : 0,
    recordingsBytes: Number(r.recordingsBytes), recordingsFiles: Number(r.recordingsFiles), level,
  };
}

export type StorageSummary =
  | { level: 'unmeasured'; params: Record<string, string> }
  | { level: 'ok' | 'low' | 'critical'; params: Record<string, string> };

export function storageSummary(report: StorageReport): StorageSummary {
  if (!report.ok) return { level: 'unmeasured', params: {} };
  return {
    level: report.level,
    params: {
      free: formatBytes(report.freeBytes), total: formatBytes(report.totalBytes),
      percent: String(report.freePercent), used: formatBytes(report.recordingsBytes), files: String(report.recordingsFiles),
    },
  };
}
