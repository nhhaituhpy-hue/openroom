import { EventEmitter } from 'node:events';
import { store, type RoomRecord } from './store.js';
import { generateInviteCode } from './auth.js';

export const inviteEvents = new EventEmitter();

export function freshCode(): string {
  for (let i = 0; i < 10; i++) {
    const code = generateInviteCode();
    if (code && !Object.hasOwn(store.data.rooms, code)) return code;
  }
  throw new Error('Cannot allocate invite');
}

export function expiry(value: unknown, scheduledAt?: number): number | null {
  const now = Date.now();
  const end = value === undefined ? Math.max(now, scheduledAt ?? 0) + 7 * 86400000 : value;
  return typeof end === 'number' && Number.isSafeInteger(end) && end > now && end <= 8.64e15 ? end : null;
}

export function activeInvite(code: string): RoomRecord | undefined {
  const room = store.data.rooms[code];
  if (!room || room.inviteRevoked || room.inviteCode !== code) return;
  if (room.inviteExpiresAt !== undefined && !(Date.now() < room.inviteExpiresAt)) return;
  return room;
}

// One current link per persistent room. Keep both indexes consistent on disk
// and in memory, even if a synchronous commit fails.
export function replaceInvite(previous: RoomRecord, next: RoomRecord): void {
  const { rooms, meetings } = store.data;
  const meeting = meetings[previous.roomId];
  const oldCode = meeting.inviteCode;
  delete rooms[previous.inviteCode];
  rooms[next.inviteCode] = next;
  meeting.inviteCode = next.inviteCode;
  try { store.save(); }
  catch (error) {
    delete rooms[next.inviteCode];
    rooms[previous.inviteCode] = previous;
    meeting.inviteCode = oldCode;
    throw error;
  }
  inviteEvents.emit('changed', previous.roomId);
}
