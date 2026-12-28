// RP-31: the running order of a meeting. Pure functions only: the agenda never
// touches the room clock — where we are is *derived* from the elapsed time the
// meeting already has, so editing the agenda cannot start, pause or stop it.
export interface AgendaItem {
  id: string;
  title: string;
  presenter: string;
  minutes: number;
}

export const AGENDA_MAX_ITEMS = 40;

export function normalizeAgenda(input: unknown): AgendaItem[] | null {
  if (!Array.isArray(input) || input.length > AGENDA_MAX_ITEMS) return null;
  const out: AgendaItem[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const presenter = typeof item.presenter === 'string' ? item.presenter.trim() : '';
    const minutes = Number(item.minutes);
    if (!title || title.length > 120 || /[\p{Cc}]/u.test(title)) return null;
    if (presenter.length > 80 || /[\p{Cc}]/u.test(presenter)) return null;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) return null;
    let id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(item.id) ? item.id : `i${out.length + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    out.push({ id, title, presenter, minutes });
  }
  return out;
}

export interface AgendaPosition {
  index: number;       // -1 before the first item, items.length when the agenda is over
  currentId: string | null;
  offsetMs: number;    // how far into the current item we are
  startedAtMs: number; // when the current item started, relative to the meeting start
}

export function agendaPosition(items: AgendaItem[], elapsedMs: number): AgendaPosition {
  const elapsed = Math.max(0, Math.floor(Number.isFinite(elapsedMs) ? elapsedMs : 0));
  let start = 0;
  for (let i = 0; i < items.length; i++) {
    const end = start + items[i].minutes * 60_000;
    if (elapsed < end) return { index: i, currentId: items[i].id, offsetMs: elapsed - start, startedAtMs: start };
    start = end;
  }
  return { index: items.length, currentId: null, offsetMs: 0, startedAtMs: start };
}
