import { store } from './store.js';

/**
 * Meeting-session tracking. A record is created when a host creates a room and
 * updated as peers join/leave. This powers the admin analytics, session
 * history and attendance views.
 *
 * Note: events are persisted on every join/leave (a small atomic JSON write).
 * At classroom scale this is cheap; if you run thousands of concurrent joins
 * you may want to batch/throttle the save.
 */

export function createMeeting(
  roomId: string,
  inviteCode: string,
  roomName: string,
  hostEmail: string,
): void {
  store.data.meetings[roomId] = {
    roomId,
    inviteCode,
    roomName,
    hostEmail,
    createdAt: Date.now(),
    closedAt: null,
    peakPeers: 0,
    joins: 0,
    uniqueNames: [],
    events: [],
  };
  store.save();
}

export function logMeetingEvent(roomId: string, type: 'joined' | 'left' | 'closed', displayName: string): void {
  const m = store.data.meetings[roomId];
  if (!m) return;
  m.events.push({ ts: Date.now(), type, displayName });
  if (m.events.length > 200) m.events.splice(0, m.events.length - 200);
  if (type === 'joined') {
    m.joins++;
    if (!m.uniqueNames.includes(displayName) && m.uniqueNames.length < 1000) m.uniqueNames.push(displayName);
  }
  if (type === 'closed') m.closedAt = Date.now();
  store.save();
}

export function touchMeetingPeak(roomId: string, peerCount: number): void {
  const m = store.data.meetings[roomId];
  if (m && peerCount > m.peakPeers) {
    m.peakPeers = peerCount;
    store.save();
  }
}

export function closeMeeting(roomId: string): void {
  const m = store.data.meetings[roomId];
  if (m && m.closedAt === null) {
    m.closedAt = Date.now();
    m.events.push({ ts: Date.now(), type: 'closed', displayName: '' });
    if (m.events.length > 200) m.events.splice(0, m.events.length - 200);
    store.save();
  }
}