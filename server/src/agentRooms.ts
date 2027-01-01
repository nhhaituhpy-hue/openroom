import { z } from 'zod';
import { assertTimingChangeAllowed, nextScheduleRevision, scheduleFields } from './schedule.js';
import { generateRoomId } from './auth.js';
import { activeInvite, expiry, freshCode, inviteEvents, replaceInvite } from './invites.js';
import { closeMeeting, createMeeting } from './sessions.js';
import type { SfuManager } from './sfu/SfuManager.js';
import { store, type RoomRecord } from './store.js';
import { dailyOccurrences, monthlyOccurrences, parseDay, seriesKey, weeklyOccurrences } from './scheduleSeries.js';
import { deleteTemplate, listTemplates, saveTemplate, templateArgs } from './templates.js';

// Require matching open records in both indexes, including for web-created rooms.
function managed(roomId: string): RoomRecord | undefined {
  const { rooms, meetings, admin } = store.data;
  if (!Object.hasOwn(meetings, roomId)) return;
  const meeting = meetings[roomId];
  if (meeting.roomId !== roomId || meeting.closedAt !== null || meeting.hostEmail !== admin.email) return;
  const room = rooms[meeting.inviteCode];
  if (room?.roomId === roomId && room.inviteCode === meeting.inviteCode &&
      room.departmentId === undefined && room.ownerId === undefined &&
      room.hostEmail === admin.email && room.e2ee === undefined) return room;
}

function summary(room: RoomRecord, sfu: SfuManager) {
  const { roomId, name, durationMinutes, waitingRoom } = room;
  // Old web forms accepted positive epoch values beyond the Date range.
  const start = new Date(room.scheduledAt ?? NaN);
  const { joins, peakPeers, clock } = store.data.meetings[roomId];
  const peers = sfu.getRoom(roomId)?.peerCount ?? 0;
  const status = clock?.pause ? 'on-break' : peers > 0 || clock?.since != null ? 'active'
    : start.getTime() > Date.now() ? 'scheduled' : 'idle';
  return {
    roomId, name, scheduledAt: start.toJSON(),
    durationMinutes: durationMinutes ?? 60, waitingRoom: waitingRoom ?? false,
    // Do not expand existing read access to internal notes or private audience labels.
    ...(room.publicSchedule === true ? { publicSchedule: true, important: room.important === true } : {}),
    status, peers, joins, peakPeers,
  };
}

const dateTime = z.iso.datetime({ offset: true });

function future(value: unknown, error: 'invalid-input' | 'invalid-expiry' = 'invalid-input'): number {
  const parsed = dateTime.safeParse(value);
  const at = parsed.success ? Date.parse(parsed.data) : NaN;
  if (!(at > Date.now())) throw new Error(error);
  return at;
}

function deadline(value: unknown, scheduledAt?: number): number {
  const end = expiry(value === undefined ? undefined : future(value, 'invalid-expiry'), scheduledAt);
  if (end === null || (scheduledAt !== undefined && end <= scheduledAt)) throw new Error('invalid-expiry');
  return end;
}

function integer(value: unknown, min: number, max: number, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error('invalid-input');
  }
  return value;
}

function allocateInvite(): string {
  try { return freshCode(); } catch { throw new Error('conflict'); }
}

function create(args: Record<string, unknown>, canPublish: boolean): RoomRecord {
  const { rooms, meetings, admin } = store.data;
  const { waitingRoom = true } = args;
  if (typeof args.name !== 'string' || /\p{Cc}/u.test(args.name) || typeof waitingRoom !== 'boolean') {
    throw new Error('invalid-input');
  }
  const name = args.name.trim();
  if (!name || name.length > 120) throw new Error('invalid-input');
  const scheduledAt = args.scheduledAt === undefined ? undefined : future(args.scheduledAt);
  const durationMinutes = integer(args.durationMinutes, 1, 1440, 60);
  const { audience, description, important, publicSchedule } = scheduleFields(args, name, scheduledAt, canPublish);
  const inviteExpiresAt = deadline(args.inviteExpiresAt, scheduledAt);
  const inviteCode = allocateInvite();
  const roomId = generateRoomId();
  if (meetings[roomId]) throw new Error('conflict');
  const room: RoomRecord = {
    roomId, name, inviteCode, hostEmail: admin.email, createdAt: Date.now(),
    inviteExpiresAt, waitingRoom, scheduledAt, durationMinutes, audience, description, important, publicSchedule,
  };
  rooms[inviteCode] = room;
  try {
    createMeeting(roomId, inviteCode, name, admin.email);
  } catch {
    delete rooms[inviteCode];
    delete meetings[roomId];
    throw new Error('storage');
  }
  return room;
}

function reschedule(room: RoomRecord, args: Record<string, unknown>, sfu: SfuManager): void {
  const scheduledAt = future(args.scheduledAt);
  const durationMinutes = integer(args.durationMinutes, 1, 1440, room.durationMinutes ?? 60);
  assertTimingChangeAllowed(room, scheduledAt, durationMinutes, sfu);
  if (room.inviteExpiresAt !== undefined && scheduledAt >= room.inviteExpiresAt) {
    throw new Error('invalid-expiry');
  }
  // Waiting guests rely on the identity of the active room object. Do not rotate it here.
  const before = { ...room };
  room.scheduleRevision = nextScheduleRevision(room);
  room.scheduledAt = scheduledAt;
  room.durationMinutes = durationMinutes;
  try { store.save(); } catch {
    delete room.scheduleRevision;
    delete room.scheduledAt;
    delete room.durationMinutes;
    Object.assign(room, before);
    throw new Error('storage');
  }
}

function cancel(room: RoomRecord, sfu: SfuManager) {
  const result = summary(room, sfu);
  if (result.status === 'active' || result.status === 'on-break') throw new Error('in-progress');
  const { roomId, inviteCode } = room;
  const { rooms, meetings } = store.data;
  // With no running clock, closeMeeting commits once, including the history-cleared case.
  const previous = meetings[roomId];
  meetings[roomId] = structuredClone(previous);
  delete rooms[inviteCode];
  try { closeMeeting(roomId); } catch {
    rooms[inviteCode] = room;
    meetings[roomId] = previous;
    throw new Error('storage');
  }
  inviteEvents.emit('changed', roomId);
  sfu.getRoom(roomId)?.close();
  return { ...result, status: 'cancelled' };
}

function invitation(room: RoomRecord) {
  const { roomId, inviteCode, inviteExpiresAt, waitingRoom } = room;
  if (activeInvite(inviteCode) !== room) throw new Error('inactive-invite');
  return {
    roomId, inviteCode, waitingRoom: waitingRoom ?? false,
    inviteExpiresAt: inviteExpiresAt === undefined ? null : new Date(inviteExpiresAt).toISOString(),
  };
}

export function runRoomTool(name: string, args: Record<string, unknown>, sfu: SfuManager, canPublish = false): Record<string, unknown> {
  if (!store.data.admin.configured || !store.data.admin.email) throw new Error('not-found');
  if (name === 'rooms_create') return summary(create(args, canPublish), sfu);
  if (name === 'rooms_series_create') return createSeries(args, sfu, canPublish);
  if (name === 'rooms_series_edit') return editSeriesOccurrence(args, sfu, canPublish);
  if (name === 'templates_list') return { templates: listTemplates() };
  if (name === 'templates_save') {
    const room = Object.values(store.data.rooms).find((r) => r.roomId === String(args.roomId ?? ''));
    if (!room) throw new Error('not-found');
    return { template: saveTemplate(room, typeof args.name === 'string' ? args.name : undefined) };
  }
  if (name === 'templates_delete') return { deleted: deleteTemplate(String(args.id ?? '')) };
  if (name === 'templates_create') {
    const template = (store.data.templates ?? {})[String(args.id ?? '')];
    if (!template) throw new Error('not-found');
    const roomName = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : template.name;
    return summary(create(templateArgs(template, roomName), canPublish), sfu);
  }
  if (name === 'rooms_list') {
    const offset = integer(args.offset, 0, Number.MAX_SAFE_INTEGER, 0);
    const limit = integer(args.limit, 1, 100, 25);
    const visible = Object.values(store.data.rooms)
      .filter(room => managed(room.roomId) === room)
      .sort((a, b) => b.createdAt - a.createdAt || a.roomId.localeCompare(b.roomId));
    const rooms = visible.slice(offset, offset + limit).map(room => summary(room, sfu));
    return { rooms, total: visible.length, offset, limit };
  }
  if (typeof args.roomId !== 'string') throw new Error('invalid-input');
  const room = managed(args.roomId);
  if (!room) throw new Error('not-found');
  if (name === 'rooms_get' || name === 'rooms_status') return summary(room, sfu);
  if (name === 'rooms_cancel') return cancel(room, sfu);
  if (name === 'rooms_reschedule') {
    // Changing the start of a listed programme also changes the public board.
    if (room.publicSchedule === true && !canPublish) throw new Error('forbidden');
    reschedule(room, args, sfu);
    return summary(room, sfu);
  }
  if (name === 'invites_get') return invitation(room);
  if (name === 'invites_rotate') {
    const inviteExpiresAt = deadline(args.inviteExpiresAt, room.scheduledAt);
    const next = { ...room, inviteCode: allocateInvite(), inviteExpiresAt, inviteRevoked: false };
    try { replaceInvite(room, next); } catch { throw new Error('storage'); }
    return invitation(next);
  }
  throw new Error('invalid-input');
}

// RP-25: create the rooms of a weekly series. Every occurrence is an ordinary
// private room; a retry with the same seriesId finds the rooms it already made
// (same seriesId and start time) and leaves them alone, so nothing duplicates
// and no older room is modified.
export function createSeries(args: Record<string, unknown>, sfu: SfuManager, canPublish = false): Record<string, unknown> {
  const { rooms } = store.data;
  const seriesId = typeof args.seriesId === 'string' ? args.seriesId.trim() : '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(seriesId)) throw new Error('invalid-input');
  const startDay = parseDay(args.startDay);
  const time = typeof args.timeOfDay === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(args.timeOfDay) ? args.timeOfDay : undefined;
  if (!startDay || !time) throw new Error('invalid-input');
  if (typeof args.name !== 'string' || !args.name.trim()) throw new Error('invalid-input');
  const skip = Array.isArray(args.skip)
    ? args.skip.filter((d): d is string => typeof d === 'string' && !!parseDay(d))
    : [];
  const repeat = args.repeat === undefined ? 'weekly' : args.repeat;
  const count = Number(args.count ?? 4);
  let days: string[];
  if (repeat === 'daily') {
    days = dailyOccurrences({ startDay, count, every: args.every === undefined ? 1 : Number(args.every), skip });
  } else if (repeat === 'monthly') {
    days = monthlyOccurrences({
      startDay, count, dayOfMonth: args.dayOfMonth === undefined ? undefined : Number(args.dayOfMonth), skip,
    });
  } else if (repeat === 'weekly') {
    days = weeklyOccurrences({ startDay, weekday: Number(args.weekday), count, skip });
  } else {
    throw new Error('invalid-input');
  }
  if (!days.length) throw new Error('invalid-input');
  const base = args.name.trim().slice(0, 100);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const day of days) {
    const scheduledAt = Date.parse(`${day}T${time}:00Z`);
    const already = Object.values(rooms).find((r) => r.seriesId === seriesId && r.scheduledAt === scheduledAt);
    if (already) { skipped.push(day); continue; }
    if (!(scheduledAt > Date.now())) { skipped.push(day); continue; } // a past day is never booked
    const room = create({ ...args, name: `${base} · ${day}`, scheduledAt: new Date(scheduledAt).toISOString() }, canPublish);
    room.seriesId = seriesId;
    room.seriesDay = day;
    created.push(room.roomId);
  }
  store.save();
  return { seriesId, days, created, skipped, keys: days.map((d) => seriesKey(seriesId, d)) };
}

// RP-26: change one occurrence of a series. Only that room is touched: a
// reschedule moves its start time, a cancel closes it like any other room.
// A room that is running (or on a break) is refused by the shared guards, so
// an edit can never cut into a live session.
export function editSeriesOccurrence(args: Record<string, unknown>, sfu: SfuManager, canPublish = false): Record<string, unknown> {
  const { rooms } = store.data;
  const seriesId = typeof args.seriesId === 'string' ? args.seriesId.trim() : '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(seriesId)) throw new Error('invalid-input');
  const day = parseDay(args.day);
  if (!day) throw new Error('invalid-input');
  const room = Object.values(rooms).find((r) => r.seriesId === seriesId && r.seriesDay === day);
  if (!room) throw new Error('not-found');
  if (args.action === 'cancel') {
    return { seriesId, day, action: 'cancel', ...cancel(room, sfu) };
  }
  if (args.action === 'reschedule') {
    const time = typeof args.timeOfDay === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(args.timeOfDay) ? args.timeOfDay : undefined;
    if (!time) throw new Error('invalid-input');
    if (room.publicSchedule === true && !canPublish) throw new Error('forbidden');
    const scheduledAt = Date.parse(`${day}T${time}:00Z`);
    if (!(scheduledAt > Date.now())) throw new Error('invalid-input');
    reschedule(room, {
      scheduledAt: new Date(scheduledAt).toISOString(),
      durationMinutes: args.durationMinutes ?? room.durationMinutes,
    }, sfu);
    return { seriesId, day, action: 'reschedule', ...summary(room, sfu) };
  }
  throw new Error('invalid-input');
}
