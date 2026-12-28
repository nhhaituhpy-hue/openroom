// Quick reactions: a small fixed set of icons, one per connection every
// `REACTION_INTERVAL_MS`. Reactions are ephemeral and never touch the
// raise-hand queue.
export const REACTION_ICONS = ['heart', 'thumb', 'clap', 'laugh', 'wow', 'question'] as const;
export type ReactionIcon = (typeof REACTION_ICONS)[number];
export const REACTION_INTERVAL_MS = 1500;

export function isReactionIcon(value: unknown): value is ReactionIcon {
  return typeof value === 'string' && (REACTION_ICONS as readonly string[]).includes(value);
}

export class ReactionLimiter {
  private last = new Map<string, number>();

  constructor(private intervalMs = REACTION_INTERVAL_MS) {}

  allow(peerId: string, now = Date.now()): boolean {
    const previous = this.last.get(peerId);
    if (previous !== undefined && now - previous < this.intervalMs) return false;
    this.last.set(peerId, now);
    return true;
  }

  forget(peerId: string): void {
    this.last.delete(peerId);
  }
}
