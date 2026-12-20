const pad = (n: number) => String(n).padStart(2, '0');
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export interface ScheduleRoom {
  roomId: string;
  name: string;
  scheduledAt?: number;
  scheduleRevision?: number;
  inviteExpiresAt?: number;
  description?: string;
  audience?: string;
  important?: boolean;
  publicSchedule?: boolean;
  durationMinutes?: number;
}

function validDay(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && localDate(new Date(year, month - 1, day, 12)) === date;
}

export function scheduleDraft(now: number, room?: ScheduleRoom, day?: string) {
  const start = new Date(room?.scheduledAt ?? now);
  if (!room) start.setHours(start.getHours() + 1, 0, 0, 0);
  const date = day ?? localDate(start);
  return {
    name: room?.name ?? '', date: validDay(date) ? date : '',
    time: day && day !== localDate(new Date(now)) ? '09:00' : localTime(start),
    duration: String(room?.durationMinutes ?? 60), description: room?.description ?? '',
    audience: room?.audience ?? '', important: room?.important ?? false, publicSchedule: room?.publicSchedule ?? false,
  };
}

type Draft = ReturnType<typeof scheduleDraft>;
interface Options {
  now: number;
  admin: boolean;
  room?: ScheduleRoom;
  privateValues?: string[];
  secret?: string;
}

export type ScheduleErrors = Partial<Record<'name' | 'date' | 'time' | 'duration' | 'audience' | 'description', string>>;
const singleLine = /[\p{Cc}\u2028\u2029]/u;

function unsafePublicText(raw: string, privateValues: string[]) {
  const text = raw.normalize('NFKC').toLowerCase();
  return /@|\/\/|www\.|\b[a-z][a-z\d+.-]*:\S|\b(?:https?|ftp|mailto|data|openroom|javascript):/.test(text)
    || /\b(?:invite(?:code)?|room(?:id)?|key)\s*=|[?#&](?:invite|room)|%[a-f0-9]{2}/.test(text)
    || /[\p{L}\d-]+\.[\p{L}]{2,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|[a-f0-9]{16}/u.test(text)
    || /ivborw0kggo|(?<![\w+\/-])[\w+\/-]{43}=?(?![\w+\/-])/.test(text)
    || privateValues.some(value => value && text.includes(value.toLowerCase()));
}

export function scheduleRequest(draft: Draft, { now, admin, room, privateValues = [], secret }: Options) {
  const errors: ScheduleErrors = {};
  if (!draft.name.trim() || draft.name.trim().length > 120 || singleLine.test(draft.name)) errors.name = 'invalid-room-name';
  if (draft.audience.trim().length > 160 || singleLine.test(draft.audience)) errors.audience = 'invalid-audience';
  if (draft.description.length > 500 || /\p{Cc}/u.test(draft.description.replace(/\n/g, ''))) {
    errors.description = 'invalid-description';
  }
  const publicSchedule = admin && draft.publicSchedule;
  for (const field of ['name', 'audience', 'description'] as const) {
    // A pasted key must never enter a payload, even after deselecting protected media.
    if ((secret && draft[field].includes(secret)) || /[A-Za-z0-9+/]{43}=/.test(draft[field])) errors[field] = 'private-key';
    else if (!errors[field] && publicSchedule && field !== 'description' && unsafePublicText(draft[field], privateValues)) {
      errors[field] = 'invalid-public-text';
    }
  }
  const durationMinutes = Number(draft.duration);
  if (!/^\d+$/.test(draft.duration) || durationMinutes < 1 || durationMinutes > 1440) errors.duration = 'invalid-duration';

  const [year, month, day] = draft.date.split('-').map(Number);
  const [hour, minute] = draft.time.split(':').map(Number);
  const start = new Date(year, month - 1, day, hour, minute);
  if (!validDay(draft.date)) errors.date = 'invalid-schedule';
  if (!draft.time || (!errors.date && (localDate(start) !== draft.date || localTime(start) !== draft.time))) {
    errors.time = 'invalid-schedule';
  }
  // Minute-wide native controls must not round an untouched instant (including a repeated DST hour).
  const original = room?.scheduledAt !== undefined ? new Date(room.scheduledAt) : null;
  const unchanged = original && localDate(original) === draft.date && localTime(original) === draft.time;
  const scheduledAt = unchanged ? original.getTime() : start.getTime();
  if (!errors.date && !errors.time && !unchanged) {
    if (scheduledAt <= now) errors[draft.date < localDate(new Date(now)) ? 'date' : 'time'] = 'past';
    else if (room?.inviteExpiresAt !== undefined && scheduledAt >= room.inviteExpiresAt) errors.time = 'invalid-expiry';
  }
  if (Object.keys(errors).length) return { errors };
  return { body: {
    name: draft.name.trim(), scheduledAt, durationMinutes,
    description: draft.description.trim(), audience: draft.audience.trim(),
    important: draft.important, publicSchedule,
    ...(room ? { scheduleRevision: room.scheduleRevision ?? 0 } : {}),
  } };
}
