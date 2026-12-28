// RP-52: how busy the server is, for the administrator. It states what it
// measured and over what period, reports 'unknown' for anything it could not
// measure or measured too long ago, and carries no machine details — no host
// name, kernel, address, path or process id.
import fs from 'node:fs';

export const HOST_STALE_MS = 15_000; // a host reading older than this is not shown as current
export const WORKER_INTERVAL_MS = 2_000;
export const WORKER_STALE_MS = 6_000;

export type CpuReport =
  | { percent: number; unknown: false }
  | { percent: null; unknown: true; reason: 'first-sample' | 'unreadable' | 'stale' };
export type MemoryReport =
  | { totalBytes: number; usedBytes: number; unknown: false }
  | { totalBytes: null; usedBytes: null; unknown: true; reason: 'unreadable' | 'stale' };
export interface WorkerReport {
  index: number;          // position in the pool, not a process id
  rooms: number;
  peers: number;
  load: number;           // the same routing weight the scheduler uses
  cpuPercent: number | null; // per core; null when there is no fresh sample
}
export interface ResourceReport {
  at: number;
  scope: 'host';
  cpu: CpuReport;
  memory: MemoryReport;
  workers: WorkerReport[];
  sampling: { workerIntervalMs: number; workerStaleMs: number; hostStaleMs: number };
}

/** Parse the first `cpu ` line of /proc/stat: busy and idle ticks. */
export function parseCpuStat(text: string): { total: number; idle: number } | null {
  const line = text.split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const parts = line.trim().split(/\s+/).slice(1).map(Number);
  if (parts.length < 4 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  const idle = parts[3] + (parts[4] ?? 0); // idle + iowait
  const total = parts.reduce((sum, n) => sum + n, 0);
  return total > 0 ? { total, idle } : null;
}

/** Share of the interval that was busy, 0..100, or null when the counters
 *  did not move forward (first sample, wrap, unreadable). */
export function cpuPercent(previous: { total: number; idle: number } | null, current: { total: number; idle: number } | null): number | null {
  if (!previous || !current) return null;
  const total = current.total - previous.total;
  const idle = current.idle - previous.idle;
  if (!(total > 0) || idle < 0 || idle > total) return null;
  const busy = 100 * (1 - idle / total);
  return Math.min(100, Math.max(0, Math.round(busy * 10) / 10));
}

/** Parse MemTotal and MemAvailable (kB) from /proc/meminfo into bytes. */
export function parseMemInfo(text: string): { totalBytes: number; availableBytes: number } | null {
  const read = (key: string) => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm').exec(text);
    return match ? Number(match[1]) * 1024 : null;
  };
  const totalBytes = read('MemTotal');
  const availableBytes = read('MemAvailable');
  if (totalBytes === null || availableBytes === null || totalBytes <= 0 || availableBytes < 0 || availableBytes > totalBytes) return null;
  return { totalBytes, availableBytes };
}

export interface HostDeps {
  readStat?: () => string | null;
  readMem?: () => string | null;
  now?: () => number;
  maxAgeMs?: number;
}

export class HostResources {
  private last: { at: number; total: number; idle: number } | null = null;
  private snapshot: { at: number; cpu: CpuReport; memory: MemoryReport } | null = null;
  private readonly readStat: () => string | null;
  private readonly readMem: () => string | null;
  private readonly now: () => number;
  private readonly maxAgeMs: number;

  constructor(deps: HostDeps = {}) {
    this.readStat = deps.readStat ?? (() => { try { return fs.readFileSync('/proc/stat', 'utf8'); } catch { return null; } });
    this.readMem = deps.readMem ?? (() => { try { return fs.readFileSync('/proc/meminfo', 'utf8'); } catch { return null; } });
    this.now = deps.now ?? (() => Date.now());
    this.maxAgeMs = deps.maxAgeMs ?? HOST_STALE_MS;
  }

  /** Read once and remember. CPU needs two readings, so the first call says
   *  'first-sample' rather than guessing a number. */
  read(): { at: number; cpu: CpuReport; memory: MemoryReport } {
    const at = this.now();
    const statText = this.readStat();
    const current = statText ? parseCpuStat(statText) : null;
    let cpu: CpuReport;
    if (!current) cpu = { percent: null, unknown: true, reason: 'unreadable' };
    else {
      const percent = cpuPercent(this.last, current);
      cpu = percent === null ? { percent: null, unknown: true, reason: 'first-sample' } : { percent, unknown: false };
      this.last = { at, total: current.total, idle: current.idle };
    }
    const memText = this.readMem();
    const mem = memText ? parseMemInfo(memText) : null;
    const memory: MemoryReport = mem
      ? { totalBytes: mem.totalBytes, usedBytes: mem.totalBytes - mem.availableBytes, unknown: false }
      : { totalBytes: null, usedBytes: null, unknown: true, reason: 'unreadable' };
    this.snapshot = { at, cpu, memory };
    return this.snapshot;
  }

  /** The last reading if it is still current, otherwise an explicit unknown. */
  report(): { at: number; cpu: CpuReport; memory: MemoryReport } {
    const snapshot = this.snapshot ?? this.read();
    if (this.now() - snapshot.at > this.maxAgeMs) {
      return {
        at: snapshot.at,
        cpu: { percent: null, unknown: true, reason: 'stale' },
        memory: { totalBytes: null, usedBytes: null, unknown: true, reason: 'stale' },
      };
    }
    return snapshot;
  }
}

/** Assemble the report. Nothing here is copied from the machine itself: the
 *  worker entries are positions in the pool and their load, nothing more. */
export function resourceReport(host: HostResources, workers: Omit<WorkerReport, 'index'>[], at = Date.now()): ResourceReport {
  const reading = host.read();
  return {
    at,
    scope: 'host',
    cpu: reading.cpu,
    memory: reading.memory,
    workers: workers.map((worker, index) => ({
      index, rooms: worker.rooms, peers: worker.peers, load: worker.load, cpuPercent: worker.cpuPercent,
    })),
    sampling: { workerIntervalMs: WORKER_INTERVAL_MS, workerStaleMs: WORKER_STALE_MS, hostStaleMs: HOST_STALE_MS },
  };
}
