/**
 * Worker load observation and selection helpers.
 *
 * Room assignment is intentionally kept out of the hot join path: resource
 * usage is sampled on a timer and cached here. A missing or stale sample is
 * treated as unknown, never as an idle worker.
 */

export type WorkerScheduler = 'round-robin' | 'least-load';

export interface WorkerUsage {
  ru_utime: number;
  ru_stime: number;
}

export interface WorkerLike {
  pid: number;
  closed?: boolean;
  getResourceUsage(): Promise<WorkerUsage>;
}

interface WorkerSample {
  lastCpuMs: number;
  lastAt: number;
  recent: number[];
  cpu: number | null;
  sampledAt: number;
}

export class WorkerLoadSampler {
  private readonly samples = new Map<WorkerLike, WorkerSample>();
  private timer?: NodeJS.Timeout;
  private sampling = false;

  constructor(
    private readonly workers: WorkerLike[],
    private readonly intervalMs = 2000,
    private readonly staleMs = 6000,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  start(): void {
    if (this.timer) return;
    void this.sample();
    this.timer = setInterval(() => void this.sample(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Read each worker once without overlapping samples. */
  async sample(): Promise<void> {
    if (this.sampling) return;
    this.sampling = true;
    try {
      await Promise.all(this.workers.map((worker) => this.sampleOne(worker)));
    } finally {
      this.sampling = false;
    }
  }

  private async sampleOne(worker: WorkerLike): Promise<void> {
    if (worker.closed) return;
    try {
      const usage = await worker.getResourceUsage();
      if (worker.closed) return;
      const now = this.clock();
      // mediasoup 3.x reports ru_utime/ru_stime already in milliseconds.
      const cpuMs = Number(usage.ru_utime) + Number(usage.ru_stime);
      if (!Number.isFinite(cpuMs) || cpuMs < 0) return;
      const previous = this.samples.get(worker);
      const next: WorkerSample = {
        lastCpuMs: cpuMs,
        lastAt: now,
        recent: previous?.recent ?? [],
        cpu: previous?.cpu ?? null,
        sampledAt: previous?.sampledAt ?? 0,
      };
      if (previous && now > previous.lastAt && cpuMs >= previous.lastCpuMs) {
        const percent = (100 * (cpuMs - previous.lastCpuMs)) / (now - previous.lastAt);
        if (Number.isFinite(percent) && percent >= 0) {
          next.recent = [...previous.recent, percent].slice(-3);
          next.cpu = next.recent.reduce((sum, value) => sum + value, 0) / next.recent.length;
          next.sampledAt = now;
        }
      }
      this.samples.set(worker, next);
    } catch {
      // Keep the last known sample; freshness below decides whether it is usable.
    }
  }

  /** CPU percentage of one core, or null when there is no fresh sample. */
  cpu(worker: WorkerLike): number | null {
    const sample = this.samples.get(worker);
    if (!sample || sample.cpu === null) return null;
    if (this.clock() - sample.sampledAt > this.staleMs) return null;
    return sample.cpu;
  }
}

export interface SelectionInput<T extends WorkerLike> {
  workers: T[];
  scheduler: WorkerScheduler;
  nextIndex: number;
  loads: Map<T, number>;
  cpus: Map<T, number | null>;
}

/**
 * Pick a worker for a new room. Least-load first compares fresh CPU samples
 * within a five percentage-point band, then the current workload score. Ties
 * fall back to round-robin from nextIndex.
 */
export function selectWorker<T extends WorkerLike>(input: SelectionInput<T>): {
  worker: T;
  nextIndex: number;
} {
  const { workers, scheduler, nextIndex, loads, cpus } = input;
  const live = workers.filter((worker) => !worker.closed);
  if (!live.length) throw new Error('no mediasoup worker available');

  if (scheduler === 'round-robin') {
    for (let offset = 0; offset < live.length; offset++) {
      const index = (nextIndex + offset) % live.length;
      const worker = live[index];
      if (worker) return { worker, nextIndex: (index + 1) % live.length };
    }
    throw new Error('no mediasoup worker available');
  }

  const cpuValues = live.map((worker) => cpus.get(worker) ?? null);
  const allFresh = cpuValues.every((value) => value !== null);
  let candidates = live;
  if (allFresh) {
    const min = Math.min(...(cpuValues as number[]));
    candidates = live.filter((_worker, index) => (cpuValues[index] as number) <= min + 5);
  }

  const minLoad = Math.min(...candidates.map((worker) => loads.get(worker) ?? 0));
  const tied = candidates.filter((worker) => (loads.get(worker) ?? 0) === minLoad);
  const start = tied.findIndex((worker) => live.indexOf(worker) >= nextIndex);
  const chosen = tied[start === -1 ? 0 : start];
  const chosenLiveIndex = live.indexOf(chosen);
  return { worker: chosen, nextIndex: (chosenLiveIndex + 1) % live.length };
}
