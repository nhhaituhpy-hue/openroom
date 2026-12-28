// Quick reactions: six fixed SVG icons, shown for three seconds and limited
// to one per connection every 1.5 s. They never touch the raise-hand queue.
export const REACTION_ICONS = ['heart', 'thumb', 'clap', 'laugh', 'wow', 'question'] as const;
export type ReactionIcon = (typeof REACTION_ICONS)[number];
export const REACTION_SHOW_MS = 3000;
export const REACTION_COOLDOWN_MS = 1500;

export const REACTION_SVG: Record<ReactionIcon, string> = {
  heart: '<path d="M12 20s-7-4.4-7-9.4A4.1 4.1 0 0 1 12 8a4.1 4.1 0 0 1 7 2.6C19 15.6 12 20 12 20z"/>',
  thumb: '<path d="M7 21V10l4-7 1 1v5h5.2a2 2 0 0 1 2 2.4l-1.2 7A2 2 0 0 1 16 21z"/><path d="M3 10h4v11H3z"/>',
  clap: '<path d="M8 15l4-9 4 9"/><path d="M5 19h14"/>',
  laugh: '<circle cx="12" cy="12" r="9"/><path d="M8 13a4.5 4.5 0 0 0 8 0"/><path d="M9 9h.01M15 9h.01"/>',
  wow: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="13" r="2.6"/><path d="M9 8h.01M15 8h.01"/>',
  question: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1 1-1.1 1.8"/><path d="M12 17h.01"/>',
};

export function reactionVisible(shownAt: number, now = Date.now(), ms = REACTION_SHOW_MS): boolean {
  return now - shownAt < ms;
}

export function reactionAllowed(lastAt: number, now = Date.now(), cooldown = REACTION_COOLDOWN_MS): boolean {
  return lastAt === 0 || now - lastAt >= cooldown;
}
