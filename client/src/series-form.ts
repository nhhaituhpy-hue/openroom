// Weekly series preview on the home page. Days are plain calendar days
// (YYYY-MM-DD) so the preview never shifts with the browser timezone; the
// server keeps the same rule in server/src/scheduleSeries.ts.
export const SERIES_MAX = 52;

export type Day = string;

export function parseDay(day: string): Day | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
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

export function weeklyDays(startDay: string, weekday: number, count: number, skip: string[] = []): Day[] {
  if (!parseDay(startDay) || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) return [];
  if (!Number.isInteger(count) || count < 1 || count > SERIES_MAX) return [];
  const out: Day[] = [];
  const skipped = new Set(skip);
  let cursor = addDays(startDay, (weekday - weekdayOf(startDay) + 7) % 7);
  for (let guard = 0; out.length < count && guard < SERIES_MAX * 4; guard++) {
    if (!skipped.has(cursor)) out.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return out;
}

// One id per preview, so pressing Save twice books the same series once.
export function newSeriesId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return 'series-' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
