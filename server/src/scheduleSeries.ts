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

// ---- daily and monthly rules (RP-27) ---------------------------------------
// Same plain calendar days as the weekly rule. Two rules are explicit:
//  • a daily series simply steps `every` days from the start day;
//  • a monthly series keeps its chosen day of the month as an anchor. A month
//    that lacks that day uses its LAST day instead (31 → 30 in April, 28 or 29
//    in February), and the anchor never drifts to a later month.
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function dayOfMonthOf(day: Day): number {
  return Number(day.slice(8, 10));
}

export interface DailyInput { startDay: Day; count: number; every?: number; skip?: Day[]; }
export function dailyOccurrences(input: DailyInput): Day[] {
  const { startDay, count } = input;
  const every = input.every ?? 1;
  if (!parseDay(startDay) || !Number.isInteger(count) || count < 1 || count > SERIES_MAX_OCCURRENCES) return [];
  if (!Number.isInteger(every) || every < 1 || every > 90) return [];
  const skip = new Set((input.skip ?? []).filter((d) => parseDay(d)));
  const out: Day[] = [];
  let cursor = startDay;
  for (let guard = 0; out.length < count && guard < SERIES_MAX_OCCURRENCES * 4; guard++) {
    if (!skip.has(cursor)) out.push(cursor);
    cursor = addDays(cursor, every);
  }
  return out;
}

export interface MonthlyInput { startDay: Day; count: number; dayOfMonth?: number; skip?: Day[]; }
export function monthlyOccurrences(input: MonthlyInput): Day[] {
  const { startDay, count } = input;
  if (!parseDay(startDay) || !Number.isInteger(count) || count < 1 || count > SERIES_MAX_OCCURRENCES) return [];
  const anchor = input.dayOfMonth ?? dayOfMonthOf(startDay);
  if (!Number.isInteger(anchor) || anchor < 1 || anchor > 31) return [];
  const skip = new Set((input.skip ?? []).filter((d) => parseDay(d)));
  const [sy, sm] = startDay.split('-').map(Number);
  const out: Day[] = [];
  for (let i = 0; out.length < count && i < SERIES_MAX_OCCURRENCES * 3; i++) {
    const year = sy + Math.floor((sm - 1 + i) / 12);
    const month = ((sm - 1 + i) % 12) + 1;
    const day = Math.min(anchor, daysInMonth(year, month));
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (date < startDay) continue; // a day earlier in the start month is not booked
    if (!skip.has(date)) out.push(date);
  }
  return out;
}
