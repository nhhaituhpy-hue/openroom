// RP-28: keeps the attendance log on the meeting record. One entry per
// connection, capped so a long-lived room cannot grow the store without bound.
import { store } from './store.js';

export interface NewEntry { id: string; name: string; role: string; email?: string; from: number; }

export function noteAttendance(roomId: string, entry: NewEntry): void {
  const m = store.data.meetings[roomId];
  if (!m) return;
  const list = (m.attendance ??= []);
  list.push({ ...entry });
  if (list.length > 2000) list.shift();
  store.schedule();
}

export function closeAttendance(roomId: string, id: string, at: number): void {
  const m = store.data.meetings[roomId];
  const list = m?.attendance;
  if (!list) return;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].id === id && list[i].to === undefined) { list[i].to = at; store.schedule(); return; }
  }
}
