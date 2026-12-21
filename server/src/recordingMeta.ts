import type { Session } from './auth.js';
import { activeAccount } from './departmentAccounts.js';
import { canHost, currentRoom } from './roomAccess.js';
import { managerTail, recordingRoom } from './sessions.js';

// Legacy uploads carry no grouping metadata. Never coalesce them by room title.
export function recordingMeta(header: string | string[] | undefined, user: Session) {
  if (header === undefined) {
    // Managed accounts must bind uploads to a room. Keep old clients working for legacy owners.
    if (user.role !== 'admin' && activeAccount(user.email)) return { error:403 };
    return { fields: {} };
  }
  if (typeof header !== 'string' || header.length > 512) return { error:400 };
  try {
    const {roomId,section,part,startedAt,durationMs} = JSON.parse(header);
    if (typeof roomId !== 'string' || !/^[a-f0-9]{16}$/.test(roomId) || typeof section !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(section) ||
        !Number.isSafeInteger(part) || part < 1 || part > 1_000_000 ||
        !Number.isSafeInteger(startedAt) || startedAt < 1 || startedAt > 8_640_000_000_000_000 ||
        !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 86_400_000) return { error:400 };
    const meeting = recordingRoom(roomId);
    if (!meeting) return { error:403 };
    // Sharing the live host role does not confer access to historical meetings.
    const room = currentRoom(roomId);
    if (user.role !== 'admin') {
      const account = activeAccount(user.email);
      const owner = meeting.hostEmail === user.email && meeting.ownerId === account?.id;
      const finishing = !room && account?.role === 'manager' &&
        managerTail(roomId, user, meeting.ownerId, account.departmentId, section);
      if (room ? !canHost(user, room) : !owner && !finishing) return { error:403 };
    }
    return { roomName:meeting.roomName, fields:{sessionId:`${roomId}:${section}`,part,startedAt,durationMs} };
  } catch { return {error:400}; }
}
