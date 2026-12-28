// RP-42: a return timer for breakout groups. Pure maths on a supplied clock so
// the countdown, the warnings and the clamp can be tested with fake times.
export const GROUP_TIMER_MAX = 3600;
export const GROUP_WARNINGS = [60, 10];

export interface TimerPlan {
  endsAt: number;
  /** Seconds left at which the group is warned before it closes. */
  warnings: number[];
}

/** `seconds` <= 0, NaN or missing clears the timer. */
export function planTimer(seconds: number, now: number): TimerPlan | null {
  const s = Math.floor(Number(seconds));
  if (!Number.isFinite(s) || s <= 0) return null;
  const total = Math.min(GROUP_TIMER_MAX, s);
  return { endsAt: now + total * 1000, warnings: GROUP_WARNINGS.filter((w) => w < total) };
}

export function remainingSeconds(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** m:ss, never negative. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
