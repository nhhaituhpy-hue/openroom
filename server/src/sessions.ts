import type { Session } from './auth.js';
import { store } from './store.js';
import { notifyMeetingEnded } from './webhook.js';

// One persistent room, multiple active intervals. Old rows keep their original events.
function clock(id: string) {
  const m = store.data.meetings[id];
  if (!m) throw new Error('Unknown meeting');
  return m.clock ??= { elapsed: 0, since: null, round: 0, pause: null, history: [] };
}

// Only send this clock to admitted room members, never to listings or reports.
export function memberStatus(id: string, now = Date.now()) {
  const c = clock(id);
  const running = c.since === null ? 0 : Math.max(0, now - c.since);
  return { elapsed: c.elapsed + running, since: c.since, round: c.round, pause: c.pause, now };
}

export function status(id: string, now = Date.now()) {
  const { pause, ...timing } = memberStatus(id, now);
  return { ...timing, pause: pause && { at: pause.at, until: pause.until } };
}

// A live clock survives a privacy reset, but the report starts at the next join.
export function reportClock(id: string) {
  const c = status(id);
  c.elapsed = Math.max(0, c.elapsed - (store.data.meetings[id].elapsedBaseline ?? 0));
  return c;
}

function commit(id: string, update: (c: ReturnType<typeof clock>) => void): void {
  const c = clock(id);
  const before = structuredClone(c);
  update(c);
  if (c.round !== before.round && c.since !== null) {
    c.history.push({start:c.since,end:c.since});
    if (c.history.length > 100) c.history.shift();
  }
  try { store.save(); }
  catch (e) { store.data.meetings[id].clock = before; throw e; }
}

export function start(id: string): void {
  const c = clock(id);
  if (c.pause || c.since !== null) return;
  commit(id, state => {
    const now = Date.now();
    const last = state.history.at(-1);
    // A brief loss of connectivity freezes time without opening another sitting.
    if (!last || now - last.end > 5 * 60_000) state.round++;
    state.since = now;
  });
}

function settle(c: ReturnType<typeof clock>, now: number): void {
  if (c.since === null) return;
  c.elapsed += Math.max(0, now - c.since);
  c.since = null;
  const entry = c.history.at(-1);
  if (entry) entry.end = now;
}

export function stop(id: string): void {
  if (clock(id).since !== null) commit(id, c => settle(c, Date.now()));
}

export function pause(id: string, until: number | null, reason: unknown = ''): void {
  if (typeof reason !== 'string' || reason.length > 240 || /[\p{Cc}\u2028\u2029]/u.test(reason)) {
    throw new Error('Invalid break');
  }
  const note = reason.trim();
  const now = Date.now();
  if (clock(id).since === null || (until !== null && (!Number.isSafeInteger(until) || until <= now))) throw new Error('Invalid break');
  commit(id, c => { settle(c, now); c.pause = { at: now, until, ...(note && { reason: note }) }; });
  const breaks = (store.data.meetings[id].breaks ??= []);
  breaks.push({ from: now });
  if (breaks.length > 200) breaks.shift();
}

export function resume(id: string): void {
  if (!clock(id).pause) throw new Error('Not paused');
  commit(id, c => { c.pause = null; c.since = Date.now(); c.round++; });
  const last = store.data.meetings[id].breaks?.at(-1);
  if (last && last.to === undefined) last.to = Date.now();
}

// Move the running anchor forward, never count time after the last known checkpoint.
export function checkpoint(shutdown = false): void {
  const now = Date.now();
  let changed = false;
  for (const m of Object.values(store.data.meetings)) {
    const c = m.clock;
    if (!c || c.since === null) continue;
    settle(c, now);
    if (!shutdown) c.since = now;
    changed = true;
  }
  if (changed || shutdown) store.save();
}

export function recover(): void {
  let changed = false;
  for (const m of Object.values(store.data.meetings)) {
    if (m.clock && m.clock.since !== null) { m.clock.since = null; changed = true; }
  }
  if (changed) store.save();
}

export function createMeeting(
  roomId: string,
  inviteCode: string,
  roomName: string,
  hostEmail: string,
  ownerId?: string,
): void {
  store.data.meetings[roomId] = {
    roomId,
    inviteCode,
    roomName,
    hostEmail,
    ...(ownerId && { ownerId }),
    createdAt: Date.now(),
    closedAt: null,
    peakPeers: 0,
    joins: 0,
    uniqueNames: [],
    events: [],
  };
  store.save();
}

export function logMeetingEvent(roomId: string, type: 'joined' | 'left' | 'closed', displayName: string, role: string = 'host'): void {
  const m = store.data.meetings[roomId];
  if (!m) return;
  if (m.historyCleared) {
    if (type !== 'joined') return;
    if (m.clock) m.elapsedBaseline = status(roomId).elapsed;
    delete m.historyCleared;
    m.createdAt = Date.now();
  }
  m.events.push({ ts: Date.now(), type, displayName });
  if (m.events.length > 200) m.events.splice(0, m.events.length - 200);
  if (type === 'joined') {
    if (role === 'host') start(roomId);
    m.joins++;
    if (!m.uniqueNames.includes(displayName) && m.uniqueNames.length < 1000) m.uniqueNames.push(displayName);
  }
  if (type === 'closed') m.closedAt = Date.now();
  store.schedule();
}

export function touchMeetingPeak(roomId: string, peerCount: number): void {
  const m = store.data.meetings[roomId];
  if (m && peerCount > m.peakPeers) {
    m.peakPeers = peerCount;
    store.schedule();
  }
}

// Closing a room stops the browser recorder asynchronously. Keep only the
// upload identity for its final parts, never a meeting or attendance data.
const tailGraceMs = 5 * 60_000;
export interface ManagerRecorder { session: Session; ownerId: string; departmentId: string }
type ManagerGrants = WeakMap<Session, { departmentId: string; slots: number; sections: Set<string> }>;
interface RecordingTail {
  hostEmail: string;
  ownerId?: string;
  roomName: string;
  expires: number;
  managers?: ManagerGrants;
}
const recordingTails = new Map<string, RecordingTail>();

export function preserveManagerTails(roomId: string, active: Iterable<ManagerRecorder | undefined>): void {
  const m = store.data.meetings[roomId];
  if (!m?.ownerId) return;
  let managers: ManagerGrants | undefined;
  for (const recorder of active) {
    if (recorder?.ownerId !== m.ownerId || !recorder.session.active()) continue;
    managers ??= new WeakMap();
    const grant = managers.get(recorder.session);
    if (grant) grant.slots++;
    else managers.set(recorder.session, { departmentId: recorder.departmentId, slots: 1, sections: new Set() });
  }
  if (managers) allowRecordingTail(roomId, m.hostEmail, m.roomName, m.ownerId, managers);
}

export function managerTail(roomId: string, session: Session, ownerId: string | undefined,
    departmentId: string, section: string): boolean {
  const tail = recordingTails.get(roomId);
  const grant = tail?.managers?.get(session);
  if (!tail || tail.ownerId !== ownerId || Date.now() >= tail.expires || !session.active() ||
      !grant || grant.departmentId !== departmentId) return false;
  // The browser announces recording before generating the section UUID. Bind
  // one section per active tab on first use; in-flight parts can recheck it.
  if (grant.sections.has(section)) return true;
  if (grant.sections.size >= grant.slots) return false;
  grant.sections.add(section);
  return true;
}

function allowRecordingTail(roomId: string, hostEmail: string, roomName: string, ownerId?: string,
    managers?: ManagerGrants): void {
  const tail = { hostEmail, ownerId, roomName, managers, expires: Date.now() + tailGraceMs };
  recordingTails.set(roomId, tail);
  setTimeout(() => {
    if (recordingTails.get(roomId) === tail) recordingTails.delete(roomId);
  }, tailGraceMs).unref();
}

export function recordingRoom(roomId: string): { hostEmail: string; ownerId?: string; roomName: string } | undefined {
  const meeting = store.data.meetings[roomId];
  if (meeting) return meeting;
  const tail = recordingTails.get(roomId);
  return tail && Date.now() < tail.expires ? tail : undefined;
}

export function closeMeeting(roomId: string): void {
  const m = store.data.meetings[roomId];
  if (m?.historyCleared) {
    if (!recordingTails.has(roomId)) allowRecordingTail(roomId, m.hostEmail, m.roomName, m.ownerId);
    delete store.data.meetings[roomId];
    store.save();
    return;
  }
  if (m && m.closedAt === null) {
    stop(roomId);
    clock(roomId).pause = null;
    m.closedAt = Date.now();
    m.events.push({ ts: Date.now(), type: 'closed', displayName: '' });
    if (m.events.length > 200) m.events.splice(0, m.events.length - 200);
    store.save();
    // RP-58: one webhook event per closed meeting, only if the admin enabled it.
    try { notifyMeetingEnded(m); } catch { /* the webhook never blocks closing */ }
  }
}