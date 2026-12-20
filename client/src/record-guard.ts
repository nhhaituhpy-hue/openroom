const WINDOW_MS = 120 * 60_000;
const WARNING_MS = 5 * 60_000;
const EMPTY_MS = 10 * 60_000;
const FLUSH_MS = 90_000; // upload timeout (60 s) plus finalization headroom

export type Reason = 'duration' | 'empty' | 'session';
export interface Decision {
  stop?: Reason;
  warning?: Reason;
  remainingMs?: number;
  sessionMs?: number;
  empty?: boolean;
}

// One guard per host join. A new WebM part is not a new recording window.
export class RecordingGuard {
  private readonly expiresAt: number;
  private deadline?: number;
  private emptyAt?: number;
  private hadGuests = false;

  constructor(sessionRemainingMs: number, joinSentAt: number) {
    // Count the entire join round trip against the budget, never in our favour.
    this.expiresAt = Number.isSafeInteger(sessionRemainingMs) && sessionRemainingMs >= 0
      ? joinSentAt + sessionRemainingMs : NaN;
  }

  canStart(now: number) {
    return now < this.expiresAt - 120_000;
  }

  start(now: number, hasGuests: boolean) {
    if (!this.canStart(now)) return false;
    this.deadline = now + WINDOW_MS;
    this.hadGuests = hasGuests;
    return true;
  }

  clear() {
    this.deadline = this.emptyAt = undefined;
    this.hadGuests = false;
  }

  check(now: number, hasGuests?: boolean): Decision {
    const sessionMs = this.expiresAt - now;
    const login = sessionMs <= WARNING_MS + FLUSH_MS ? { sessionMs } : {};
    if (this.deadline === undefined) return login;
    // Do not let a queued join cancel an already elapsed countdown after sleep.
    if (hasGuests && (this.emptyAt === undefined || now < this.emptyAt)) {
      this.hadGuests = true;
      this.emptyAt = undefined;
    } else if (hasGuests === false && this.hadGuests) {
      this.emptyAt ??= now + EMPTY_MS;
    }
    const end = Math.min(this.deadline, this.emptyAt ?? Infinity, this.expiresAt - FLUSH_MS);
    const reason = end === this.expiresAt - FLUSH_MS ? 'session' : end === this.deadline ? 'duration' : 'empty';
    const remainingMs = end - now;
    if (remainingMs <= 0) return { ...login, stop: reason };
    if (this.emptyAt === undefined && remainingMs > WARNING_MS) return login;
    return { ...login, warning: reason, remainingMs, empty: this.emptyAt !== undefined };
  }

  extend(now: number, reason: 'duration' | 'empty') {
    if (this.check(now).warning !== reason) return;
    if (reason === 'empty') this.emptyAt = now + EMPTY_MS;
    else this.deadline = now + WINDOW_MS;
  }
}

// Some monotonic clocks pause during sleep. Compare elapsed time, not the
// browser's date with the server's, and never give time back on a clock reset.
export function guardClock(wall = Date.now(), mono = performance.now()) {
  let elapsed = 0;
  let lastWall = wall;
  return (nextWall = Date.now(), nextMono = performance.now()) => {
    elapsed = Math.max(nextWall - wall, elapsed + Math.max(0, nextMono - mono));
    if (nextWall < lastWall) wall = nextWall - elapsed;
    lastWall = nextWall;
    mono = nextMono;
    return elapsed;
  };
}
