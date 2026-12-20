import type { SfuManager } from './sfu/SfuManager.js';
import { store, type RoomRecord } from './store.js';

export class ScheduleError extends Error {
  constructor(code: string, readonly status = 400) { super(code); }
}

function validStart(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
}

function validDuration(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1440;
}

function validName(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim() && value.trim().length <= 120 && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function validAudience(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length <= 160 && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

function unsafeText(text: string): boolean {
  const normalized = text.trim().normalize('NFKC');
  // Guest URLs and QR data, key material and 16-hex room identifiers.
  return /@|\/\/|\b[a-z][a-z\d+.-]*:\S|\b(?:https?|ftp|mailto|data|openroom|javascript):/i.test(normalized) ||
    /iVBORw0KGgo|(?<![\w+\/-])[\w+\/-]{43}=?(?![\w+\/-])/i.test(normalized) ||
    /\b(?:invite(?:code)?|room(?:id)?|key)\s*=|[?#&](?:invite|room)|%[a-f0-9]{2}/i.test(normalized) ||
    /[\p{L}\d-]+\.[\p{L}]{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[a-f0-9]{16}\b|\b[a-f0-9]{64}\b/iu.test(normalized);
}

// Shared by the browser (epoch milliseconds) and MCP (already parsed ISO dates).
export function scheduleFields(input: Record<string, unknown>, name: string, scheduledAt: number | undefined,
    canPublish: boolean) {
  const { description = '', audience = '', durationMinutes = 60, important = false, publicSchedule = false } = input;
  if (!validName(name)) throw new ScheduleError('invalid-room-name');
  if (typeof description !== 'string' || description.length > 500 || /\p{Cc}/u.test(description.replaceAll('\n', ''))) {
    throw new ScheduleError('invalid-description');
  }
  if (!validAudience(audience)) throw new ScheduleError('invalid-audience');
  if (!validDuration(durationMinutes)) throw new ScheduleError('invalid-duration');
  if (typeof important !== 'boolean') throw new ScheduleError('invalid-important');
  if (typeof publicSchedule !== 'boolean') throw new ScheduleError('invalid-public-schedule');
  if (publicSchedule && !canPublish) throw new ScheduleError('forbidden', 403);
  if ((publicSchedule || scheduledAt !== undefined) && !validStart(scheduledAt)) {
    throw new ScheduleError('invalid-schedule');
  }
  if (publicSchedule) {
    // Only authorized publishers may reach the private index. Reject before
    // saving: after invite rotation a read-time check alone loses the match.
    const contains = containsIdentifier();
    if (unsafeText(name) || unsafeText(audience) || contains(name) || contains(audience)) {
      throw new ScheduleError('invalid-public-text');
    }
  }
  return { description: description.trim(), audience: audience.trim(), important, publicSchedule, durationMinutes };
}

function scheduledRoom(roomId: string): RoomRecord | undefined {
  const { rooms, meetings } = store.data;
  if (typeof roomId !== 'string' || !roomId) return;
  const m = meetings[roomId];
  if (!m || m.roomId !== roomId || m.closedAt !== null || typeof m.inviteCode !== 'string' || !m.inviteCode) return;
  const room = rooms[m.inviteCode];
  if (room?.roomId === roomId && room.inviteCode === m.inviteCode && room.hostEmail === m.hostEmail &&
      validStart(room.scheduledAt)) return room;
}

// Codes are configurable in length. Index by length once per request, not a
// scan of all private rooms for each published field. Include historical rows.
function containsIdentifier() {
  const codes = new Set<string>();
  const lengths = new Set<number>();
  function add(value: unknown) {
    if (typeof value !== 'string' || !value) return;
    codes.add(value.toUpperCase());
    lengths.add(value.length);
  }
  for (const [code, room] of Object.entries(store.data.rooms)) {
    add(code);
    add(room?.roomId);
  }
  for (const meeting of Object.values(store.data.meetings)) {
    add(meeting?.inviteCode);
    add(meeting?.roomId);
  }
  return (text: string) => {
    const upper = text.trim().normalize('NFKC').toUpperCase();
    for (const size of lengths) {
      for (let i = 0; i <= upper.length - size; i++) {
        if (codes.has(upper.slice(i, i + size))) return true;
      }
    }
    return false;
  };
}

export function publicSchedule(params: URLSearchParams) {
  const start = params.get('from');
  const end = params.get('to');
  if (params.size !== 2 || !start || !end || !/^\d+$/.test(start) || !/^\d+$/.test(end)) return;
  const from = Number(start);
  const to = Number(end);
  if (!validStart(to) || from >= to || to - from > 35 * 86400000) return;

  let contains: ReturnType<typeof containsIdentifier> | undefined;
  const events = [];
  for (const room of Object.values(store.data.rooms)) {
    if (room?.publicSchedule !== true || scheduledRoom(room.roomId) !== room) continue;
    const { name, scheduledAt, durationMinutes = 60, audience = '', important = false } = room;
    if (scheduledAt === undefined || !validDuration(durationMinutes) || scheduledAt >= to ||
        scheduledAt + durationMinutes * 60000 <= from) continue;
    contains ??= containsIdentifier();
    if (!validName(name) || !validAudience(audience) || typeof important !== 'boolean' ||
        unsafeText(name) || unsafeText(audience) || contains(name) || contains(audience)) continue;
    events.push({ name, scheduledAt, durationMinutes, audience, important });
  }
  events.sort((a, b) => a.scheduledAt - b.scheduledAt);
  return { now: Date.now(), events };
}

export function assertTimingChangeAllowed(room: RoomRecord, scheduledAt: number, durationMinutes: number, sfu: SfuManager) {
  if (scheduledAt === room.scheduledAt && durationMinutes === (room.durationMinutes ?? 60)) return;
  const { clock } = store.data.meetings[room.roomId];
  if (clock?.since != null || clock?.pause || (sfu.getRoom(room.roomId)?.peerCount ?? 0) > 0) {
    throw new ScheduleError('in-progress', 409);
  }
}

export function nextScheduleRevision({ scheduleRevision = 0 }: RoomRecord): number {
  if (!Number.isSafeInteger(scheduleRevision) || scheduleRevision < 0 || scheduleRevision === Number.MAX_SAFE_INTEGER) {
    throw new ScheduleError('conflict', 409);
  }
  return scheduleRevision + 1;
}

const editKeys = ['name', 'scheduledAt', 'durationMinutes', 'description', 'audience', 'important', 'publicSchedule',
  'scheduleRevision'];

export function editSchedule(roomId: string, input: Record<string, unknown>, sfu: SfuManager) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== editKeys.length ||
      !editKeys.every(key => Object.hasOwn(input, key))) throw new ScheduleError('invalid-input');
  const room = scheduledRoom(roomId);
  if (!room) throw new ScheduleError('not-found', 404);
  const { name, scheduledAt, scheduleRevision } = input;
  if (typeof scheduleRevision !== 'number' || !Number.isSafeInteger(scheduleRevision) || scheduleRevision < 0) {
    throw new ScheduleError('invalid-input');
  }
  if (scheduleRevision !== (room.scheduleRevision ?? 0)) throw new ScheduleError('conflict', 409);
  if (typeof name !== 'string') throw new ScheduleError('invalid-room-name');
  if (!validStart(scheduledAt)) throw new ScheduleError('invalid-schedule');
  const fields = scheduleFields(input, name, scheduledAt, true);
  const meeting = store.data.meetings[roomId];
  const moved = scheduledAt !== room.scheduledAt;
  assertTimingChangeAllowed(room, scheduledAt, fields.durationMinutes, sfu);
  if (moved && scheduledAt <= Date.now()) throw new ScheduleError('invalid-schedule');
  if (moved && room.inviteExpiresAt !== undefined && scheduledAt >= room.inviteExpiresAt) {
    throw new ScheduleError('invalid-expiry');
  }

  // Keep the active room object for pending admission. Roll back absent legacy
  // fields too, not just values that happened to be present before the edit.
  const changes = { name: name.trim(), scheduledAt, ...fields, scheduleRevision: nextScheduleRevision(room) };
  const before = { ...room };
  const previousName = meeting.roomName;
  Object.assign(room, changes);
  meeting.roomName = changes.name;
  try { store.save(); } catch (error) {
    for (const key of editKeys) if (!Object.hasOwn(before, key)) Reflect.deleteProperty(room, key);
    Object.assign(room, before);
    meeting.roomName = previousName;
    throw error;
  }
  return changes;
}
