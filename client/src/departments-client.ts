export type Department = { id: string; name: string; disabled: boolean };
export type Role = 'host' | 'manager';
export type Account = Department & { email: string; departmentId: string; role: Role; pending: boolean };
export type Directory = {
  revision: number; managed: boolean; departments: Department[]; accounts: Account[];
  audit: { at: number; action: string; target: string; fromOwnerId?: string; toOwnerId?: string }[];
};
export type Change =
  | { action: 'transfer'; room: Room; ownerId: string }
  | { action: 'lock'; id: string; disabled: boolean }
  | { action: 'reset' | 'revoke'; id: string }
  | { action: 'policy'; managed: boolean }
  | { action: 'department'; name: string; id?: string; disabled?: boolean }
  | ({ action: 'account'; name: string; role: Role } & ({ id: string } | { email: string; departmentId: string }));

type Fields = { name: string; email: string; role: string; departmentId: string };
export function draft(kind: 'account' | 'department', directory: Directory, fields: Fields,
  mailbox: (value: string) => boolean, existing?: Department | Account): Change | 'invalid-name' | 'invalid-role' | 'invalid-email' | 'invalid-department' {
  const name = fields.name.trim();
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) return 'invalid-name';
  if (kind === 'department') return existing
    ? { action: kind, name, id: existing.id, disabled: existing.disabled }
    : { action: kind, name };
  const { role, departmentId } = fields;
  if (role !== 'host' && role !== 'manager') return 'invalid-role';
  if (existing) return { action: kind, name, id: existing.id, role };
  const email = fields.email.trim();
  if (!mailbox(email)) return 'invalid-email';
  if (!directory.departments.some(d => d.id === departmentId && !d.disabled)) return 'invalid-department';
  return { action: kind, name, email, departmentId, role };
}

const endpoint = '/api/admin/directory';

async function request(path: string, body?: object) {
  const response = await fetch(path, {
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', method: body ? 'POST' : 'GET',
    headers: { 'X-OpenRoom': '1', 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (response.status === 401 || (response.status === 403 && path === endpoint)) throw 'unauthorized';
  if (response.status === 429) throw 'rate-limited';
  const data = await response.json();
  if (!response.ok || data?.error || (body && data?.ok !== true)) throw data?.error ?? new Error();
  return data;
}

export async function readDirectory(): Promise<Directory> {
  const { revision, managed, departments, accounts, audit } = await request(endpoint);
  if (!Number.isSafeInteger(revision) || revision < 0 || typeof managed !== 'boolean' ||
      !Array.isArray(accounts) || !Array.isArray(departments) || !Array.isArray(audit)) throw new Error();
  return { revision, managed, departments, accounts, audit };
}

export type Activation = { activationToken: string; expiresAt: number };
export function activationLink(origin: string, issued: Activation) {
  return new URL('/home#activate=' + issued.activationToken, origin).href;
}

export async function saveChange(revision: number, change: Change): Promise<Activation | undefined> {
  if (change.action === 'transfer') {
    const { room, ownerId } = change;
    await request(`/api/rooms/${encodeURIComponent(room.roomId)}/transfer`, { revision, ownerId, expectedOwnerId: room.ownerId });
    return;
  }
  const result = await request(endpoint, { ...change, revision });
  if (change.action === 'reset' || (change.action === 'account' && !('id' in change))) {
    const { activationToken, expiresAt } = result;
    if (typeof activationToken !== 'string' || !/^[a-f0-9]{64}$/i.test(activationToken) ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !Number.isFinite(new Date(expiresAt).getTime())) throw new Error();
    return { activationToken, expiresAt };
  }
}

export type Room = { name: string; roomId: string; ownerId: string; departmentId: string };
type RoomResponse = Room & {
  peers: number; e2ee?: string; publicSchedule?: boolean; clock?: { since: number | null; pause?: unknown } | null;
};

// Retain only handover metadata. In particular, never keep invitations in the directory.
export async function readRooms(): Promise<Room[]> {
  const { rooms } = await request('/api/rooms');
  if (!Array.isArray(rooms)) throw new Error();
  return rooms.filter((r: RoomResponse) => r.departmentId && r.ownerId && r.roomId && !r.e2ee && !r.publicSchedule &&
    r.peers === 0 && r.clock?.since == null && !r.clock?.pause)
    .map(({ name, roomId, ownerId, departmentId }: RoomResponse) => ({ name, roomId, ownerId, departmentId }));
}

export function recipients(room: Room, data: Directory) {
  if (!data.departments.some(d => d.id === room.departmentId && !d.disabled)) return [];
  return data.accounts.filter(a => a.departmentId === room.departmentId && a.id !== room.ownerId && !a.disabled && !a.pending);
}

export async function checkAdmin() {
  const me = await request('/api/auth/me');
  if (me?.role !== 'admin') throw 'unauthorized';
}
