import { scheduleDraft, scheduleRequest, type ScheduleRoom } from './schedule-form';
import { strongPassword } from './adminFields';

// Undefined is ordinary /home; null is a broken link, never an auth redirect.
export function takeActivation(hash: string, history: Pick<History, 'replaceState'>): string | null | undefined {
  if (!hash.startsWith('#activate')) return undefined;
  history.replaceState(null, '', '/home');
  return /^#activate=([a-f0-9]{64})$/i.exec(hash)?.[1] ?? null;
}

export type PasswordErrors = Partial<Record<'current' | 'password' | 'repeat', 'required' | 'weak' | 'different' | 'mismatch' | 'incorrect'>>;

export function passwordRequest(token: string | null | undefined, values: { current: string; password: string; repeat: string }) {
  const { current, password, repeat } = values;
  const errors: PasswordErrors = {};
  if (token === undefined && !current) errors.current = 'required';
  if (!strongPassword(password)) errors.password = 'weak';
  else if (token === undefined && current === password) errors.password = 'different';
  if (!repeat || password !== repeat) errors.repeat = 'mismatch';
  if (token === null || Object.keys(errors).length) return { errors };
  return token === undefined
    ? { path: '/api/auth/change-password', body: { currentPassword: current, password } }
    : { path: '/api/auth/activate', body: { token, password } };
}

export interface HostAccount {
  id: string;
  name: string;
  departmentId: string;
  departmentName: string;
  role: 'host' | 'manager';
}

export interface RoomOwnership {
  ownerId?: string;
  ownerName?: string;
  departmentId?: string;
  mine?: boolean;
  e2ee?: string;
}

// Only classify rows already returned by the authenticated room list.
export function roomScope(account: HostAccount | undefined, room: RoomOwnership) {
  if (!account || !room.departmentId || room.departmentId !== account.departmentId) return;
  if (room.mine ?? (room.ownerId === account.id)) return 'mine';
  if (account.role === 'manager' && !room.e2ee) return 'department';
}

export interface DepartmentRoom extends ScheduleRoom, RoomOwnership {
  peers: number;
  clock?: { since: number | null; pause: unknown } | null;
}

export function canReschedule(account: HostAccount | undefined, room: DepartmentRoom) {
  return !!roomScope(account, room) && !!room.scheduledAt && !room.publicSchedule &&
    Number.isSafeInteger(room.scheduleRevision) && room.scheduleRevision! >= 0 &&
    room.peers === 0 && room.clock?.since == null && !room.clock?.pause;
}

type Timing = { date: string; time: string; duration: string };
export function rescheduleRequest(account: HostAccount | undefined, room: DepartmentRoom, timing: Timing, now: number) {
  if (!canReschedule(account, room)) return { failure: 'forbidden' };
  const { date, time, duration } = timing;
  // Reuse the local time, DST, duration, and invitation expiry checks. Never send metadata.
  const result = scheduleRequest({ ...scheduleDraft(now), name: room.name, date, time, duration }, { room, now, admin: false });
  if (!result.body) return { errors: result.errors };
  const { scheduledAt, durationMinutes, scheduleRevision } = result.body;
  return { body: { scheduledAt, durationMinutes, scheduleRevision } };
}

// Never turn an activation secret into an invite URL, including a bare token.
export function inviteCode(raw: string): string {
  const code = raw.trim();
  return /^[a-z0-9]{1,128}$/i.test(code) && !/^[a-f0-9]{64}$/i.test(code) ? code.toUpperCase() : '';
}

export function extractCode(raw: string): string {
  const s = raw.trim();
  // Reject whole fragments before extracting a guest code, even for mixed or broken links.
  if (/#|%23/i.test(s)) return '';
  const match = s.match(/[?&]invite=([^&]*)/i);
  if (match) return inviteCode(match[1]);
  return inviteCode(s.replace(/\/+$/, '').split('/').pop() ?? '');
}
