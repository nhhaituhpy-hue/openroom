// RP-52: the admin resource view's pure part — no DOM, no network.
export type Cpu = { percent: number | null; unknown: boolean };
export type Memory = { totalBytes: number | null; usedBytes: number | null; unknown: boolean };
export type Worker = { index: number; rooms: number; peers: number; load: number; cpuPercent: number | null };
export type Resources = {
  at: number;
  scope: string;
  cpu: Cpu;
  memory: Memory;
  workers: Worker[];
  sampling: { workerIntervalMs: number; workerStaleMs: number; hostStaleMs: number } | null;
};
export type ResourcesView =
  | { state: 'unmeasured' }
  | { state: 'measured'; at: number; cpu: Cpu; memory: Memory; workers: Worker[];
      sampling: { workerIntervalMs: number; workerStaleMs: number; hostStaleMs: number } | null };

const unknownCpu: Cpu = { percent: null, unknown: true };
const unknownMemory: Memory = { totalBytes: null, usedBytes: null, unknown: true };

/** Only what the server is allowed to report is shown; anything else is
 *  unmeasured, never an idle machine. */
export function readResources(data: unknown): ResourcesView {
  if (!data || typeof data !== 'object') return { state: 'unmeasured' };
  const r = data as Record<string, any>;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.scope !== 'host') return { state: 'unmeasured' };
  const cpu: Cpu = r.cpu && typeof r.cpu.percent === 'number' && Number.isFinite(r.cpu.percent)
    ? { percent: Math.min(100, Math.max(0, r.cpu.percent)), unknown: false }
    : unknownCpu;
  const memory: Memory = r.memory && typeof r.memory.totalBytes === 'number' && typeof r.memory.usedBytes === 'number' &&
    r.memory.totalBytes > 0 && r.memory.usedBytes >= 0 && r.memory.usedBytes <= r.memory.totalBytes
    ? { totalBytes: r.memory.totalBytes, usedBytes: r.memory.usedBytes, unknown: false }
    : unknownMemory;
  const workers: Worker[] = Array.isArray(r.workers) ? r.workers.filter((w: any) => w && typeof w.index === 'number').map((w: any) => ({
    index: Number(w.index), rooms: Number(w.rooms) || 0, peers: Number(w.peers) || 0, load: Number(w.load) || 0,
    cpuPercent: typeof w.cpuPercent === 'number' && Number.isFinite(w.cpuPercent) ? Math.min(100, Math.max(0, w.cpuPercent)) : null,
  })) : [];
  const s = r.sampling;
  const sampling = s && typeof s.workerIntervalMs === 'number' && typeof s.workerStaleMs === 'number' && typeof s.hostStaleMs === 'number'
    ? { workerIntervalMs: s.workerIntervalMs, workerStaleMs: s.workerStaleMs, hostStaleMs: s.hostStaleMs } : null;
  return { state: 'measured', at: r.at, cpu, memory, workers, sampling };
}
