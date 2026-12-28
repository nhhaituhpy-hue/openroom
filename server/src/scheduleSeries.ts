// Weekly series: a finite list of private occurrences, each one an ordinary
// room. Dates are plain calendar days (YYYY-MM-DD) so nothing shifts with the
// server timezone; a skipped day is simply left out before saving.
export const SERIES_MAX_OCCURRENCES = 52;

export type Day = string; // YYYY-MM-DD

export function parseDay(day: unknown): Day | undefined {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return day;
}

export function addDays(day: Day, days: number): Day {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function weekdayOf(day: Day): number {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export interface SeriesInput {
  startDay: Day;      // first day to consider (inclusive)
  weekday: number;    // 0 = Sunday … 6 = Saturday
  count: number;      // how many occurrences to produce after skips
  skip?: Day[];       // days left out before saving
}

// Produces exactly `count` days, stepping week by week from the first matching
// weekday on or after startDay and leaving out every skipped day.
export function weeklyOccurrences(input: SeriesInput): Day[] {
  const { startDay, weekday, count } = input;
  if (!parseDay(startDay) || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return [];
  if (!Number.isInteger(count) || count < 1 || count > SERIES_MAX_OCCURRENCES) return [];
  const skip = new Set((input.skip ?? []).filter((d) => parseDay(d)));
  const out: Day[] = [];
  let cursor = startDay;
  const shift = (weekday - weekdayOf(startDay) + 7) % 7;
  cursor = addDays(cursor, shift);
  for (let guard = 0; out.length < count && guard < SERIES_MAX_OCCURRENCES * 4; guard++) {
    if (!skip.has(cursor)) out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

// Idempotency key for one occurrence of a series: a retry of the same series
// maps to the same key, so nothing is created twice.
export function seriesKey(seriesId: string, day: Day): string {
  return `${seriesId}:${day}`;
}
