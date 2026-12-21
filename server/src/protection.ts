export type Limits = { enabled: boolean; burst: number; roomLimit: number; retrySeconds: number };
export const defaults: Limits = { enabled: true, burst: 20, roomLimit: 120, retrySeconds: 2 };
let limits = { ...defaults };
const stats = { blocked: 0, suspicious: 0, handshakes: 0 };

export function configureLimits(next: Limits): void {
  limits = { ...next };
}

export function protectionStats(): { blocked: number; suspicious: number; handshakes: number } {
  return { ...stats };
}

export function blocked(): false {
  stats.blocked++;
  return false;
}

// Expiry-ordered maps. Reinsert on refresh and sweep only a fixed amount per
// request so neither idle time nor key churn makes one join scan the table.
function put<T extends { until: number }>(table: Map<string, T>, key: string, value: T, now: number): boolean {
  table.delete(key);
  let swept = 0;
  for (const [id, item] of table) {
    if (item.until > now || ++swept > 8) break;
    table.delete(id);
  }
  if (table.size >= 10_000) return false;
  table.set(key, value);
  return true;
}

type RoomWindow = { times: number[]; first: number; suspiciousUntil: number; until: number };
const rooms = new Map<string, RoomWindow>();

// An anonymous hint can only add friction. Missing/rotated IDs never exempt a
// request from the per-socket, address, process or room budgets.
type Failure = { count: number; retryAt: number; until: number };
const failures = new Map<string, Failure>();
export function retryKey(roomId: string, session: unknown): string | undefined {
  if (typeof session === 'string' && session.length === 32 && /^[a-f0-9]+$/.test(session)) {
    return `${roomId}:${session}`;
  }
}

export function guestFailed(key: string | undefined): void {
  if (!limits.enabled || !key) return;
  const now = Date.now();
  const old = failures.get(key);
  const count = old && old.until > now ? Math.min(old.count + 1, 10) : 1;
  const seconds = count === 1 ? 0 : Math.min(120, limits.retrySeconds * 2 ** (count - 2));
  put(failures, key, { count, retryAt: now + seconds * 1000, until: now + 180_000 }, now);
}

export function allowRetry(key: string | undefined): boolean {
  if (!limits.enabled || !key) return true;
  const failure = failures.get(key);
  if (failure && failure.retryAt > Date.now()) return blocked();
  return true;
}

export function guestSucceeded(key: string | undefined): void {
  if (key) failures.delete(key);
}

export function guestRisk(roomId: string, key: string | undefined): { allowed: boolean; suspicious: boolean } {
  // Disabling cooldowns and the room ceiling must not disable automatic verification.
  const now = Date.now();
  const failure = limits.enabled && key && failures.get(key);
  if (!allowRetry(key)) return { allowed: false, suspicious: true };
  const room = rooms.get(roomId) ?? { times: [], first: 0, suspiciousUntil: 0, until: 0 };
  const times = room.times;
  while (room.first < times.length && times[room.first] <= now - 60_000) room.first++;
  if (limits.enabled && times.length - room.first >= limits.roomLimit) return { allowed: blocked(), suspicious: false };
  room.until = now + 60_000;
  if (!put(rooms, roomId, room, now)) return { allowed: blocked(), suspicious: false };
  // Keep at most the largest configurable rolling window even with rate caps off.
  if (times.length - room.first >= 2000) room.first++;
  if (room.first * 2 >= times.length && room.first) {
    times.splice(0, room.first);
    room.first = 0;
  }
  times.push(now);
  if (times[times.length - limits.burst] > now - 10_000) room.suspiciousUntil = now + 30_000;
  const suspicious = room.suspiciousUntil > now || !!(failure && failure.until > now && failure.count >= 2);
  if (suspicious) stats.suspicious++;
  return { allowed: true, suspicious };
}

// Keep a separate, bounded lane for validated sessions, so a busy shared
// network cannot lock a host out. A role or an arbitrary cookie never suffices.
const lanes = [false, true].map(() => ({
  sources: new Map<string, { count: number; until: number }>(),
  count: 0, until: 0, idle: new Map<string, number>(), totalIdle: 0,
}));

export function allowHandshake(source: string, authenticated: boolean): boolean {
  stats.handshakes++;
  const lane = lanes[Number(authenticated)];
  const now = Date.now();
  if (lane.until <= now) {
    lane.until = now + 60_000;
    lane.count = 0;
  }
  if (lane.count >= (authenticated ? 1200 : 6000)) return blocked();
  let window = lane.sources.get(source);
  if (!window || window.until <= now) {
    window = { count: 0, until: now + 60_000 };
    if (!put(lane.sources, source, window, now)) return blocked();
  }
  if (++window.count > 1200) return blocked();
  lane.count++;
  return true;
}

export function reserveUnjoined(source: string, authenticated: boolean): (() => void) | undefined {
  const lane = lanes[Number(authenticated)];
  const count = lane.idle.get(source) ?? 0;
  if (count >= 512 || lane.totalIdle >= (authenticated ? 512 : 2048)) {
    blocked();
    return;
  }
  lane.totalIdle++;
  lane.idle.set(source, count + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    lane.totalIdle--;
    const remaining = lane.idle.get(source)! - 1;
    if (remaining) lane.idle.set(source, remaining);
    else lane.idle.delete(source);
  };
}

// A server-issued proof challenge is a continuation, not a new join. This is
// only a one-use accounting credit; the gate must still verify the proof.
type Risk = ReturnType<typeof guestRisk>;
const credits = new WeakMap<object, {
  code: string; revision: number; key?: string; id: string; risk: Risk; until: number;
}>();

export function holdProofAttempt(socket: object, code: string, revision: number,
  key: string | undefined, id: string, risk: Risk): void {
  if (risk.allowed && id && id.length <= 128) {
    credits.set(socket, { code, revision, key, id, risk, until: Date.now() + 90_000 });
  }
}

export function takeProofAttempt(socket: object, code: string, revision: number,
  key: string | undefined, id: unknown): Risk | undefined {
  const pending = credits.get(socket);
  if (!pending) return;
  credits.delete(socket);
  if (pending.until > Date.now() && pending.code === code && pending.revision === revision &&
      pending.key === key && pending.id === id) return pending.risk;
}
