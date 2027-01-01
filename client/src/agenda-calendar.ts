import { api } from './api';
import { initI18n } from './i18n';
import { nextBoundary, scheduledRooms, type CalendarRoom } from './agenda-model';
import { heading, results, selection, type State } from './agenda-view';
import { initOccurrences } from './occurrence-view';

initI18n();
let rooms: CalendarRoom[] = [];
let state: State = 'pending';
let generation = 0;
let timer: number | undefined;

function render() {
  clearTimeout(timer);
  const now = Date.now();
  const view = selection('calendar', now);
  heading(view);
  results(view, rooms, state, now);
  if (state === 'ready') timer = window.setTimeout(render, nextBoundary(rooms, now) - now);
  document.querySelector<HTMLElement>('#dates')!.hidden = state !== 'ready';
  document.querySelector<HTMLElement>('#tools')!.hidden = state !== 'ready';
}

async function load() {
  const id = ++generation;
  rooms = [];
  state = 'pending';
  render();
  if (document.hidden) return;
  try {
    const me = await api('/api/auth/me');
    if (id !== generation) return;
    if (me?.role !== 'admin') return location.replace('/admin');
    const data = await api('/api/rooms');
    if (id !== generation) return;
    if (!Array.isArray(data?.rooms)) throw new Error('No calendar');
    rooms = scheduledRooms(data.rooms);
    state = 'ready';
  } catch {
    if (id !== generation) return;
    state = 'error';
  }
  render();
}

document.addEventListener('openroom:lang', render);
initOccurrences(() => void load());
document.querySelector('#retry')!.addEventListener('click', load);
document.addEventListener('visibilitychange', load);
window.addEventListener('pagehide', () => {
  generation++;
  rooms = [];
  state = 'pending';
  render();
});
window.addEventListener('pageshow', event => { if (event.persisted && !document.hidden && state === 'pending') void load(); });
void load();
