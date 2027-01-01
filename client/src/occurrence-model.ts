// RP-26: moving one occurrence of a series. Pure — no DOM, no network.
// The server books a series occurrence as a UTC day (seriesDay) and a UTC
// time of day, so a local time the person picks has to be converted and must
// stay on the same UTC day, or the occurrence would no longer be found.

export interface UtcDayTime { day: string; time: string }

/** Local calendar day + local HH:MM + minutes ahead of UTC → UTC day and HH:MM. */
export function utcFromLocal(localDay: string, hhmm: string, offsetMinutes: number): UtcDayTime | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDay) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const asUtc = Date.parse(`${localDay}T${hhmm}:00Z`);
  if (!Number.isFinite(asUtc)) return null;
  const utc = new Date(asUtc - offsetMinutes * 60_000).toISOString();
  return { day: utc.slice(0, 10), time: utc.slice(11, 16) };
}

/** The local calendar day and HH:MM of an instant, for the form's default. */
export function localParts(ms: number): { day: string; time: string } {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    day: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

export function sameDay(a: string, b: string): boolean { return a === b; }
