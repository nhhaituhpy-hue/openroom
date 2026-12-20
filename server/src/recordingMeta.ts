import { recordingRoom } from './sessions.js';

// Legacy uploads carry no grouping metadata. Never coalesce them by room title.
export function recordingMeta(header: string | string[] | undefined, user: {role:string;email:string}) {
  if (header === undefined) return { fields: {} };
  if (typeof header !== 'string' || header.length > 512) return { error:400 };
  try {
    const {roomId,section,part,startedAt,durationMs} = JSON.parse(header);
    if (typeof roomId !== 'string' || !/^[a-f0-9]{16}$/.test(roomId) || typeof section !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(section) ||
        !Number.isSafeInteger(part) || part < 1 || part > 1_000_000 ||
        !Number.isSafeInteger(startedAt) || startedAt < 1 || startedAt > 8_640_000_000_000_000 ||
        !Number.isSafeInteger(durationMs) || durationMs < 0 || durationMs > 86_400_000) return { error:400 };
    const meeting = recordingRoom(roomId);
    if (!meeting || (user.role !== 'admin' && meeting.hostEmail !== user.email)) return { error:403 };
    return { roomName:meeting.roomName, fields:{sessionId:`${roomId}:${section}`,part,startedAt,durationMs} };
  } catch { return {error:400}; }
}
