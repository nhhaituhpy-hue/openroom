import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { activeInvite } from '../invites.js';

interface Entry {
  roomId: string;
  displayName: string;
  code: string;
  finish(error?: string): void;
}

// Never join a Socket.IO room or create an SFU peer for a pending request.
// Request IDs are single-use, even if a socket cancels and applies again.
export class WaitingRoom {
  private readonly entries = new Map<string, Entry>();

  constructor(private notify: (roomId: string, event: string, data: unknown) => void) {}

  list(roomId: string) {
    return [...this.entries].filter(([, e]) => e.roomId === roomId)
      .map(([id, e]) => ({ id, displayName: e.displayName }));
  }

  enqueue(roomId: string, displayName: string, code: string) {
    if (this.entries.size >= 5000 || this.list(roomId).length >= config.maxPeersPerRoom) return;
    const id = randomUUID();
    const result = new Promise<string | undefined>(resolve => {
      const remaining = (activeInvite(code)?.inviteExpiresAt ?? Infinity) - Date.now();
      const timer = setTimeout(() => finish(activeInvite(code) ? 'waiting-timeout' : 'invalid-invite'),
        Math.min(remaining, 5 * 60_000));
      const finish = (error?: string) => {
        if (!this.entries.delete(id)) return;
        clearTimeout(timer);
        this.notify(roomId, 'waiting:remove', { id });
        resolve(error);
      };
      this.entries.set(id, { roomId, displayName, code, finish });
      this.notify(roomId, 'waiting:add', { id, displayName });
    });
    return { result, cancel: () => this.entries.get(id)?.finish('cancelled') };
  }

  invalidate(roomId: string, reason: 'invalid-invite' | 'entry-paused' = 'invalid-invite'): void {
    for (const entry of this.entries.values()) {
      if (entry.roomId === roomId) entry.finish(reason);
    }
  }

  decide(roomId: string, id: string, admit: boolean): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.roomId !== roomId) return false;
    entry.finish(!activeInvite(entry.code) ? 'invalid-invite' : admit ? undefined : 'rejected');
    return true;
  }
}
