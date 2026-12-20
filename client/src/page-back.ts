import { parseDay } from './agenda-model';

// Accept only URLs the app itself emits. Never store or replay arbitrary queries or fragments.
export function safeRoute(value: unknown, origin: string): string | null {
  if (typeof value !== 'string') return null;
  const path = value.startsWith(origin + '/') ? value.slice(origin.length) : value;
  if (['/', '/?tab=host', '/home', '/admin', '/schedule', '/calendar'].includes(path)) return path;
  const date = /^\/(?:schedule|calendar)\?(day|month)=(.+)$/.exec(path);
  return date && parseDay(date[2] + (date[1] === 'month' ? '-01' : '')) ? path : null;
}

type Entry = Pick<NavigationHistoryEntry, 'url' | 'id' | 'key' | 'getState'>;

export function backTarget(current: URL, previous?: Entry): { path: string; key?: string } {
  // no-referrer can hide even same-origin URLs. Fragment navigations can copy state,
  // so only trust a marker written for this exact entry, and never over a visible URL.
  const state = previous?.getState?.() as { id: string; path: string } | undefined;
  const path = safeRoute(previous?.url ?? (state && state.id === previous?.id ? state.path : null), current.origin);
  if (path && current.href !== current.origin + path) return { path, key: previous?.key };
  if (current.pathname !== '/calendar') return { path: '/' };
  const day = current.searchParams.get('day');
  return { path: day && parseDay(day) ? `/calendar?month=${day.slice(0, 7)}` : '/admin' };
}

type PageNavigation = {
  currentEntry: NavigationHistoryEntry;
  entries(): NavigationHistoryEntry[];
  updateCurrentEntry(options: { state: unknown }): void;
  traverseTo(key: string): void;
};

export function initPageBack() {
  const buttons = document.querySelectorAll<HTMLButtonElement>('[data-page-back]');
  if (!buttons.length) return;
  const nav = (window as Window & { navigation?: PageNavigation }).navigation;
  const path = safeRoute(location.href, location.origin);
  if (nav?.currentEntry && path) nav.updateCurrentEntry({ state: { id: nav.currentEntry.id, path } });
  for (const button of buttons) {
    button.onclick = () => {
      const previous = nav?.currentEntry && nav.entries()[nav.currentEntry.index - 1];
      const target = backTarget(new URL(location.href), previous);
      if (nav && target.key) nav.traverseTo(target.key);
      else location.replace(target.path);
    };
  }
}
