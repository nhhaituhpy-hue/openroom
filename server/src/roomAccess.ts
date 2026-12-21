import type { SfuManager } from './sfu/SfuManager.js';
import { activeAccount, directory, recordAction } from './departmentAccounts.js';
import { store, type RoomRecord } from './store.js';

export function currentRoom(roomId: string): RoomRecord | undefined {
  const meeting = store.data.meetings[roomId];
  if (!meeting || meeting.roomId !== roomId || meeting.closedAt !== null) return;
  const room = store.data.rooms[meeting.inviteCode];
  if (room?.roomId === roomId && room.inviteCode === meeting.inviteCode && room.hostEmail === meeting.hostEmail &&
      room.ownerId === meeting.ownerId) {
    return room;
  }
}

// Only for current room operations, never reports, downloads or agent credentials.
export function canHost(user: { email: string; role: string }, room: RoomRecord): boolean {
  if (user.role === 'admin') return true;
  if (user.role !== 'host') return false;
  if (room.departmentId === undefined && room.ownerId === undefined) {
    return room.hostEmail === user.email && !activeAccount(user.email);
  }
  if (!room.departmentId || !room.ownerId || currentRoom(room.roomId) !== room) return false;
  const account = activeAccount(user.email);
  if (!account || account.departmentId !== room.departmentId) return false;
  if (account.id === room.ownerId) return user.email === room.hostEmail;
  return room.e2ee === undefined && account.role === 'manager';
}

export function transferRoom(roomId: string, input: { ownerId: string; expectedOwnerId: string; revision: number },
    sfu: SfuManager) {
  const room = currentRoom(roomId);
  if (!room) return { status: 404, error: 'not-found' };
  if (!room.departmentId || !room.ownerId || room.publicSchedule !== false || room.e2ee !== undefined) {
    return { status: 403, error: 'forbidden' };
  }
  const { revision, accounts } = directory();
  if (input.revision !== revision || input.expectedOwnerId !== room.ownerId) {
    return { status: 409, error: 'stale-directory' };
  }
  const owner = accounts.find(a => a.id === room.ownerId);
  const target = accounts.find(a => a.id === input.ownerId);
  // A disabled owner may need a replacement; the replacement must be active now.
  if (!owner || owner.departmentId !== room.departmentId || owner.email !== room.hostEmail ||
      !target || target.id === owner.id || target.departmentId !== room.departmentId ||
      activeAccount(target.email)?.id !== target.id) return { status: 400, error: 'invalid-owner' };
  const meeting = store.data.meetings[roomId];
  if (meeting.clock?.since != null || meeting.clock?.pause || (sfu.getRoom(roomId)?.peerCount ?? 0) > 0) {
    return { status: 409, error: 'room-busy' };
  }

  // recordAction is copy-on-write. Preserve account identity for concurrent password checks.
  const previous = store.data.directory;
  try {
    // Waiting guests hold the live invite object; handover does not rotate it.
    room.ownerId = target.id;
    room.hostEmail = target.email;
    meeting.hostEmail = target.email;
    meeting.ownerId = target.id;
    recordAction('transfer', roomId, { fromOwnerId: input.expectedOwnerId, toOwnerId: target.id });
    store.save();
  } catch {
    room.hostEmail = meeting.hostEmail = owner.email;
    room.ownerId = meeting.ownerId = owner.id;
    store.data.directory = previous;
    return { status: 503, error: 'storage-unavailable' };
  }
}
