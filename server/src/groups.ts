// RP-40: breakout groups for an ordinary room. A group is its own SFU Room and
// its own socket.io room (`g-<mainRoomId>-<n>`), so media, chat and panels
// cannot cross between groups or the main room. Nothing here is persisted:
// groups live in memory for the meeting and disappear with it.
export const GROUP_MAX = 8;

export interface GroupInfo {
  id: string;
  name: string;
  members: string[];
  createdAt: number;
}

export type GroupBlock = 'groups-disabled' | 'recording' | 'on-break' | null;

/** A room that is end-to-end encrypted, protected, recording or on a break
 *  cannot open groups (design v1). */
export function groupsBlock(input: { e2ee?: boolean; protectedRoom?: boolean; recording?: boolean; onBreak?: boolean }): GroupBlock {
  if (input.e2ee || input.protectedRoom) return 'groups-disabled';
  if (input.recording) return 'recording';
  if (input.onBreak) return 'on-break';
  return null;
}

export function groupIdFor(mainRoomId: string, n: number): string {
  return `g-${mainRoomId}-${n}`;
}

export function isGroupRoom(roomId: string): boolean {
  return /^g-/.test(roomId);
}

interface Group {
  id: string;
  name: string;
  members: Set<string>;
  createdAt: number;
  emptySince: number | null;
}

export class GroupRegistry {
  private readonly groups = new Map<string, Group>();
  private readonly invites = new Map<string, string>(); // peerId -> groupId
  private readonly seat = new Map<string, string>(); // peerId -> groupId
  private next = 1;

  constructor(private readonly mainRoomId: string) {}

  list(): GroupInfo[] {
    return [...this.groups.values()].map((g) => ({ id: g.id, name: g.name, members: [...g.members], createdAt: g.createdAt }));
  }

  create(name?: string): GroupInfo | null {
    if (this.groups.size >= GROUP_MAX) return null;
    let n = this.next;
    while (this.groups.has(groupIdFor(this.mainRoomId, n))) n++;
    this.next = n + 1;
    const id = groupIdFor(this.mainRoomId, n);
    const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : `Nhóm ${n}`;
    const now = Date.now();
    const group: Group = { id, name: label, members: new Set(), createdAt: now, emptySince: now };
    this.groups.set(id, group);
    return { id, name: label, members: [], createdAt: group.createdAt };
  }

  /** A guest may be in one group at a time; an older invite is replaced. */
  invite(groupId: string, peerId: string): boolean {
    if (!this.groups.has(groupId)) return false;
    const current = this.seat.get(peerId);
    if (current === groupId) return false;
    if (this.invites.get(peerId) === groupId) return false;
    this.invites.set(peerId, groupId);
    return true;
  }

  pendingInvite(peerId: string): string | null {
    return this.invites.get(peerId) ?? null;
  }

  decline(peerId: string): void {
    this.invites.delete(peerId);
  }

  groupOf(peerId: string): string | null {
    return this.seat.get(peerId) ?? null;
  }

  /** Accepting the pending invite moves the peer; the invite is single use. */
  accept(peerId: string): string | null {
    const groupId = this.invites.get(peerId);
    if (!groupId) return null;
    this.invites.delete(peerId);
    const group = this.groups.get(groupId);
    if (!group) return null;
    const previous = this.seat.get(peerId);
    if (previous && previous !== groupId) this.groups.get(previous)?.members.delete(peerId);
    group.members.add(peerId);
    group.emptySince = null;
    this.seat.set(peerId, groupId);
    return groupId;
  }

  /** Leaving a group returns the peer to the main room. */
  leave(peerId: string): string | null {
    const groupId = this.seat.get(peerId);
    if (!groupId) return null;
    const group = this.groups.get(groupId);
    this.seat.delete(peerId);
    if (group) {
      group.members.delete(peerId);
      if (group.members.size === 0) group.emptySince = Date.now();
    }
    return groupId;
  }

  /** A peer that disconnected is simply gone from its group. */
  forget(peerId: string): string | null {
    this.invites.delete(peerId);
    return this.leave(peerId);
  }

  /** Closing a group returns everyone in it; the id is never reused. */
  close(groupId: string): string[] {
    const group = this.groups.get(groupId);
    if (!group) return [];
    const members = [...group.members];
    for (const peerId of members) {
      if (this.seat.get(peerId) === groupId) this.seat.delete(peerId);
    }
    for (const [peerId, invited] of this.invites) {
      if (invited === groupId) this.invites.delete(peerId);
    }
    this.groups.delete(groupId);
    return members;
  }

  closeAll(): { groupId: string; members: string[] }[] {
    return [...this.groups.keys()].map((groupId) => ({ groupId, members: this.close(groupId) }));
  }

  /** Groups that have been empty for longer than `idleMs` may be closed. */
  emptyGroups(idleMs: number, now = Date.now()): string[] {
    return [...this.groups.values()]
      .filter((g) => g.members.size === 0 && g.emptySince !== null && now - g.emptySince >= idleMs)
      .map((g) => g.id);
  }
}

const registries = new Map<string, GroupRegistry>();

export function groupRegistryFor(mainRoomId: string): GroupRegistry {
  let registry = registries.get(mainRoomId);
  if (!registry) { registry = new GroupRegistry(mainRoomId); registries.set(mainRoomId, registry); }
  return registry;
}

export function dropGroupRegistry(mainRoomId: string): void {
  registries.delete(mainRoomId);
}
