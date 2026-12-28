// Calendar navigation uses civil dates, never fixed 24-hour offsets or UTC date strings.
export function dayKey(date: Date): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

export function parseDay(key: string | null): Date | null {
  if (!key || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(key)) return null;
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return dayKey(date) === key ? date : null;
}

export function shiftDay(date: Date, offset: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

export function shiftMonth(date: Date, offset: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

// Anchor the whole strip to local Monday, even when the chosen day is Sunday.
export function weekDays(date: Date): Date[] {
  const monday = shiftDay(date, -((date.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
}

export function monthDays(date: Date): Date[] {
  const start = shiftMonth(date, 0);
  const length = shiftDay(shiftMonth(date, 1), -1).getDate();
  return Array.from({ length }, (_, index) => shiftDay(start, index));
}

export interface Session {
  name: string;
  scheduledAt: number;
  durationMinutes: number;
  audience: string;
  important: boolean;
}

export interface CalendarRoom extends Session {
  roomId: string;
  description: string;
  publicSchedule: boolean;
  seriesId?: string;
  seriesDay?: string;
}

type Room = Partial<CalendarRoom> & { name: string; roomId: string };

export function scheduledRooms(rooms: Room[]): CalendarRoom[] {
  const result: CalendarRoom[] = [];
  for (const room of rooms) {
    if (typeof room.scheduledAt !== 'number' || !Number.isFinite(room.scheduledAt)) continue;
    result.push({
      roomId: room.roomId, name: room.name, scheduledAt: room.scheduledAt,
      durationMinutes: room.durationMinutes ?? 60, audience: room.audience ?? '',
      description: room.description ?? '', important: room.important === true,
      publicSchedule: room.publicSchedule === true,
      ...(typeof room.seriesId === 'string' && room.seriesId ? { seriesId: room.seriesId } : {}),
      ...(typeof room.seriesDay === 'string' && room.seriesDay ? { seriesDay: room.seriesDay } : {}),
    });
  }
  return result.sort((a, b) => a.scheduledAt - b.scheduledAt);
}

export function endOf(event: Session): number {
  return event.scheduledAt + event.durationMinutes * 60_000;
}

export function onDay<T extends Session>(events: T[], date: Date): T[] {
  const start = shiftDay(date, 0).getTime();
  const end = shiftDay(date, 1).getTime();
  return events.filter(event => event.scheduledAt < end && endOf(event) > start);
}

export function inMonth<T extends Session>(events: T[], date: Date): T[] {
  const from = +shiftMonth(date, 0);
  const to = +shiftMonth(date, 1);
  return events.filter(event => event.scheduledAt < to && endOf(event) > from);
}

export function statusAt(event: Session, now: number) {
  return now < event.scheduledAt ? 'upcoming' : now < endOf(event) ? 'live' : 'ended';
}

export function nextBoundary(events: Session[], now: number): number {
  let next = shiftDay(new Date(now), 1).getTime();
  for (const event of events) {
    const boundary = now < event.scheduledAt ? event.scheduledAt : endOf(event);
    if (boundary > now) next = Math.min(next, boundary);
  }
  return next;
}

export async function fetchSchedule(days: Date[], signal: AbortSignal, request = fetch) {
  const from = days[0].getTime();
  const to = shiftDay(days[days.length - 1], 1).getTime();
  const response = await request(`/api/schedule?from=${from}&to=${to}`, {
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
  });
  if (!response.ok) throw new Error('Schedule unavailable');
  const data = await response.json();
  if (!Number.isSafeInteger(data?.now) || !Array.isArray(data.events)) throw new Error('Invalid schedule');
  const events: Session[] = data.events.map(({ name, scheduledAt, durationMinutes, audience, important }: Session) => {
    if (typeof name !== 'string' || !Number.isSafeInteger(scheduledAt) || !Number.isInteger(durationMinutes)
      || durationMinutes <= 0 || typeof audience !== 'string' || typeof important !== 'boolean') {
      throw new Error('Invalid session');
    }
    return { name, scheduledAt, durationMinutes, audience, important };
  });
  return { now: data.now as number, events: events.sort((a, b) => a.scheduledAt - b.scheduledAt) };
}
