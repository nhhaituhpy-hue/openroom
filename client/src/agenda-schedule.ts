import { initI18n } from './i18n';
import { fetchSchedule, nextBoundary, type Session } from './agenda-model';
import { heading, results, selection, type State } from './agenda-view';

initI18n();
const pollInterval = 15_000;
let offset = 0;
let events: Session[] = [];
let state: State = 'pending';
let view = selection('schedule', Date.now());
let active: AbortController | undefined;
let poll: number | undefined;
let boundary: number | undefined;

function render() {
  clearTimeout(boundary);
  const now = Date.now() + offset;
  const next = selection('schedule', now);
  const changed = +next.days[0] !== +view.days[0];
  if (changed || +next.today !== +view.today) heading(next);
  view = next;
  if (changed) {
    // The unpinned guide follows local midnight, including the last night of a month.
    clear();
    void refresh();
    return;
  }
  results(view, events, state, now);
  if (!document.hidden) {
    boundary = window.setTimeout(render, nextBoundary(events, now) - now);
  }
}

function clear() {
  active?.abort();
  active = undefined;
  clearTimeout(poll);
  clearTimeout(boundary);
  events = [];
  state = 'pending';
  results(view, events, state, Date.now() + offset);
}

async function refresh() {
  if (document.hidden || active) return;
  clearTimeout(poll);
  const controller = new AbortController();
  active = controller;
  const deadline = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const data = await fetchSchedule(view.days, controller.signal);
    if (active !== controller) return;
    if (controller.signal.aborted) throw new Error('Timeout');
    offset = data.now - Date.now();
    events = data.events;
    state = 'ready';
  } catch {
    if (active !== controller) return;
    events = [];
    state = 'error';
  } finally {
    clearTimeout(deadline);
  }
  active = undefined;
  poll = window.setTimeout(refresh, pollInterval);
  render();
}

function restart() {
  clear();
  if (!document.hidden) void refresh();
}

document.addEventListener('openroom:lang', () => {
  heading(view);
  render();
});
document.querySelector('#retry')!.addEventListener('click', restart);
document.addEventListener('visibilitychange', restart);
window.addEventListener('pagehide', clear);
window.addEventListener('pageshow', event => { if (event.persisted && !active) restart(); });
heading(view);
restart();
