/**
 * Local connection quality for the personal connection panel.
 *
 * Everything here is computed from the receive transport's own stats in this
 * tab: nothing is collected centrally, stored or shared with other peers.
 */

export interface StatsEntry {
  [key: string]: unknown;
}

/** Turn an RTCStatsReport (or an array of reports) into a plain list. */
export function statList(report: unknown): StatsEntry[] {
  const out: StatsEntry[] = [];
  if (!report) return out;
  const withForEach = report as { forEach?: (cb: (entry: StatsEntry) => void) => void };
  if (typeof withForEach.forEach === 'function') {
    withForEach.forEach((entry) => {
      out.push(entry);
    });
    return out;
  }
  if (Array.isArray(report)) {
    for (const entry of report) if (entry && typeof entry === 'object') out.push(entry as StatsEntry);
  }
  return out;
}

/**
 * Round-trip time of the candidate pair the transport is actually using, in
 * whole milliseconds. Returns null when the stats carry no sample yet; a
 * missing sample is never reported as 0 ms.
 */
export function readRttMs(stats: unknown): number | null {
  const pairs = statList(stats).filter((entry) => entry.type === 'candidate-pair');
  if (!pairs.length) return null;
  const nominated = pairs.filter((entry) => entry.nominated === true || entry.selected === true);
  const chosen = nominated.length
    ? nominated[0]
    : pairs.filter((entry) => entry.state === 'succeeded').length === 1
      ? pairs.find((entry) => entry.state === 'succeeded')
      : undefined;
  if (!chosen) return null;
  const seconds = chosen.currentRoundTripTime;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  return Math.round(seconds * 1000);
}

export interface AudioSourceSample {
  ssrc: number;
  received: number;
  lost: number;
}

/** Inbound audio rows of a stats report, one per SSRC. */
export function audioSources(stats: unknown): Map<number, AudioSourceSample> {
  const sources = new Map<number, AudioSourceSample>();
  for (const entry of statList(stats)) {
    if (entry.type !== 'inbound-rtp' || entry.kind !== 'audio') continue;
    const ssrc = typeof entry.ssrc === 'number' ? entry.ssrc : null;
    if (ssrc === null) continue;
    const received = Number(entry.packetsReceived);
    const lost = Number(entry.packetsLost);
    if (!Number.isFinite(received) || !Number.isFinite(lost)) continue;
    sources.set(ssrc, { ssrc, received, lost });
  }
  return sources;
}

/**
 * Audio loss from two samples of the same inbound source. A new speaker is a
 * new SSRC and only becomes a baseline; sources are never mixed, and a window
 * without packets reports null instead of 0 %.
 */
export class AudioLossMeter {
  private previous = new Map<number, AudioSourceSample>();
  private transport: unknown = null;

  reset(transport: unknown = null): void {
    this.previous.clear();
    this.transport = transport;
  }

  sample(stats: unknown, transport: unknown): number | null {
    if (transport !== this.transport) {
      this.previous.clear();
      this.transport = transport;
    }
    const current = audioSources(stats);
    let received = 0;
    let lost = 0;
    let pairs = 0;
    for (const [ssrc, now] of current) {
      const before = this.previous.get(ssrc);
      if (!before) continue;
      const dReceived = now.received - before.received;
      const dLost = now.lost - before.lost;
      if (dReceived < 0 || dLost < 0) continue; // counters restarted: new baseline
      if (dReceived + dLost <= 0) continue;
      received += dReceived;
      lost += dLost;
      pairs++;
    }
    this.previous = current;
    if (!pairs) return null;
    return Math.round((lost / (received + lost)) * 1000) / 10;
  }
}

export type NetworkState = 'normal' | 'weak';

/** Sustained audio loss that turns the weak-link hint on. */
export const WEAK_LOSS_PERCENT = 5;
/** Loss that counts as recovery once it lasts for several samples. */
export const CLEAR_LOSS_PERCENT = 2;
export const WEAK_SAMPLES = 3;
export const CLEAR_SAMPLES = 3;

/**
 * Turns loss samples into one hint. It needs several bad samples in a row
 * before warning, several good ones before clearing, and a missing sample
 * counts as neither. It never changes any setting by itself.
 */
export class NetworkMonitor {
  private state: NetworkState = 'normal';
  private bad = 0;
  private good = 0;

  get current(): NetworkState {
    return this.state;
  }

  reset(): void {
    this.state = 'normal';
    this.bad = 0;
    this.good = 0;
  }

  push(lossPercent: number | null): NetworkState {
    if (lossPercent === null) {
      this.bad = 0;
      this.good = 0;
      return this.state;
    }
    if (this.state === 'normal') {
      this.good = 0;
      if (lossPercent >= WEAK_LOSS_PERCENT) {
        this.bad++;
        if (this.bad >= WEAK_SAMPLES) {
          this.state = 'weak';
          this.bad = 0;
        }
      } else {
        this.bad = 0;
      }
    } else {
      this.bad = 0;
      if (lossPercent <= CLEAR_LOSS_PERCENT) {
        this.good++;
        if (this.good >= CLEAR_SAMPLES) {
          this.state = 'normal';
          this.good = 0;
        }
      } else {
        this.good = 0;
      }
    }
    return this.state;
  }
}

export interface QualitySample {
  rttMs: number | null;
  lossPercent: number | null;
  state: NetworkState;
}

export const QUALITY_SAMPLE_MS = 2000;

export interface ConnectionQualityDeps {
  /** Current receive transport (what this tab receives on), or null. */
  getTransport: () => unknown;
  /** Send transport: latency falls back to it while nothing is received. */
  getSendTransport?: () => unknown;
  /** Called for every sample, including the reset that clears stale numbers. */
  onSample: (sample: QualitySample) => void;
  intervalMs?: number;
  setInterval?: (cb: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearInterval?: (id: ReturnType<typeof setInterval>) => void;
}

const statsReader = (transport: unknown): (() => Promise<unknown>) | null => {
  const getStats = (transport as { getStats?: unknown } | null)?.getStats;
  return typeof getStats === 'function' ? (getStats as () => Promise<unknown>).bind(transport) : null;
};

/**
 * Samples the call's transports while it is open. Latency is read from the
 * receive transport first and from the send transport when nothing arrives
 * (a host who only publishes still sees a number). Switching to a new
 * transport (reconnect, ICE restart) discards the old numbers before any new
 * sample is shown.
 */
export class ConnectionQuality {
  private readonly getTransport: () => unknown;
  private readonly getSendTransport: () => unknown;
  private readonly onSample: (sample: QualitySample) => void;
  private readonly intervalMs: number;
  private readonly setTimer: (cb: () => void, ms: number) => ReturnType<typeof setInterval>;
  private readonly clearTimer: (id: ReturnType<typeof setInterval>) => void;
  private readonly loss = new AudioLossMeter();
  private readonly monitor = new NetworkMonitor();
  private timer: ReturnType<typeof setInterval> | null = null;
  private transport: unknown = null;
  private sendTransport: unknown = null;
  private busy = false;
  private last: QualitySample = { rttMs: null, lossPercent: null, state: 'normal' };

  constructor(deps: ConnectionQualityDeps) {
    this.getTransport = deps.getTransport;
    this.getSendTransport = deps.getSendTransport ?? (() => null);
    this.onSample = deps.onSample;
    this.intervalMs = deps.intervalMs ?? QUALITY_SAMPLE_MS;
    this.setTimer = deps.setInterval ?? ((cb, ms) => setInterval(cb, ms));
    this.clearTimer = deps.clearInterval ?? ((id) => clearInterval(id));
  }

  get sample(): QualitySample {
    return this.last;
  }

  start(): void {
    if (this.timer) return;
    void this.poll();
    this.timer = this.setTimer(() => void this.poll(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
    this.reset();
  }

  reset(): void {
    this.transport = null;
    this.sendTransport = null;
    this.loss.reset(null);
    this.monitor.reset();
    this.last = { rttMs: null, lossPercent: null, state: 'normal' };
    this.onSample(this.last);
  }

  private sameConnection(recv: unknown, send: unknown): boolean {
    return recv === this.getTransport() && send === this.getSendTransport();
  }

  async poll(): Promise<void> {
    if (this.busy) return;
    const recv = this.getTransport();
    const send = this.getSendTransport();
    const readRecv = statsReader(recv);
    const readSend = statsReader(send);
    if (!readRecv && !readSend) {
      if (this.transport !== null || this.sendTransport !== null || this.last.rttMs !== null) this.reset();
      return;
    }
    if (recv !== this.transport || send !== this.sendTransport) {
      // A different connection must not inherit the previous connection's numbers.
      this.transport = recv;
      this.sendTransport = send;
      this.loss.reset(recv);
      this.monitor.reset();
      this.last = { rttMs: null, lossPercent: null, state: 'normal' };
      this.onSample(this.last);
    }
    this.busy = true;
    try {
      const recvStats = readRecv ? await readRecv() : null;
      if (!this.sameConnection(recv, send)) return; // a stale result from an old transport
      const sendStats = readSend ? await readSend() : null;
      if (!this.sameConnection(recv, send)) return;
      const lossPercent = recv ? this.loss.sample(recvStats, recv) : null;
      this.last = {
        rttMs: readRttMs(recvStats) ?? readRttMs(sendStats),
        lossPercent,
        state: this.monitor.push(lossPercent),
      };
      this.onSample(this.last);
    } catch {
      /* stats are best effort */
    } finally {
      this.busy = false;
    }
  }
}
