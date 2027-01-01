import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dailyOccurrences, daysInMonth, monthlyOccurrences, parseDay, seriesKey, weeklyOccurrences, weekdayOf } from '../dist/scheduleSeries.js';

test('RP-25 weekly occurrences are finite, private days and skips are left out', () => {
  // 2027-01-04 is a Monday.
  assert.equal(weekdayOf('2027-01-04'), 1);
  const days = weeklyOccurrences({ startDay: '2027-01-04', weekday: 1, count: 4, skip: ['2027-01-18'] });
  assert.deepEqual(days, ['2027-01-04', '2027-01-11', '2027-01-25', '2027-02-01']);
  const fromMid = weeklyOccurrences({ startDay: '2027-01-06', weekday: 1, count: 2 });
  assert.deepEqual(fromMid, ['2027-01-11', '2027-01-18'], 'starts at the first matching weekday on or after the start day');
});

test('RP-25 boundaries: year end, leap day and bad input', () => {
  assert.deepEqual(weeklyOccurrences({ startDay: '2027-12-20', weekday: 1, count: 3 }), ['2027-12-20', '2027-12-27', '2028-01-03']);
  assert.deepEqual(weeklyOccurrences({ startDay: '2028-02-21', weekday: 1, count: 2 }), ['2028-02-21', '2028-02-28']);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29', 'leap year day exists');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01', 'no leap day in 2027');
  assert.equal(parseDay('2027-02-30'), undefined);
  assert.equal(parseDay('2027-2-3'), undefined);
  assert.deepEqual(weeklyOccurrences({ startDay: 'nope', weekday: 1, count: 2 }), []);
  assert.deepEqual(weeklyOccurrences({ startDay: '2027-01-04', weekday: 7, count: 2 }), []);
  assert.deepEqual(weeklyOccurrences({ startDay: '2027-01-04', weekday: 1, count: 0 }), []);
  assert.deepEqual(weeklyOccurrences({ startDay: '2027-01-04', weekday: 1, count: 53 }), [], 'more than a year is refused');
});

test('RP-25 a retry of the same series maps to the same key, so nothing duplicates', () => {
  const a = weeklyOccurrences({ startDay: '2027-01-04', weekday: 1, count: 3 });
  const b = weeklyOccurrences({ startDay: '2027-01-04', weekday: 1, count: 3 });
  assert.deepEqual(a, b);
  assert.deepEqual(a.map((d) => seriesKey('s1', d)), a.map((d) => seriesKey('s1', d)));
  assert.notDeepEqual(a.map((d) => seriesKey('s1', d)), a.map((d) => seriesKey('s2', d)), 'another series is a different key');
});

test('RP-27 monthly series keeps its anchor and clamps to the last day of short months', () => {
  // 31st across February (2027 has 28, 2028 has 29), April (30) and back to 31.
  const days = monthlyOccurrences({ startDay: '2027-01-31', count: 5 });
  assert.deepEqual(days, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  const leap = monthlyOccurrences({ startDay: '2028-01-31', count: 3 });
  assert.deepEqual(leap, ['2028-01-31', '2028-02-29', '2028-03-31']);
  // The anchor does not drift: after a clamped February, March is the 31st again.
  assert.deepEqual(monthlyOccurrences({ startDay: '2027-01-15', dayOfMonth: 31, count: 2 }), ['2027-01-31', '2027-02-28']);
  // A start day late in the month skips the earlier day of that same month.
  assert.deepEqual(monthlyOccurrences({ startDay: '2027-03-21', dayOfMonth: 20, count: 2 }), ['2027-04-20', '2027-05-20'], 'an earlier day of the start month is not booked');
  assert.deepEqual(monthlyOccurrences({ startDay: '2027-03-20', count: 2 }), ['2027-03-20', '2027-04-20'], 'the start day itself still counts');
  // Year boundary and a skipped month.
  assert.deepEqual(monthlyOccurrences({ startDay: '2027-11-30', count: 4, skip: ['2027-12-30'] }), ['2027-11-30', '2028-01-30', '2028-02-29', '2028-03-30']);
  assert.deepEqual(monthlyOccurrences({ startDay: '2027-01-31', count: 2, dayOfMonth: 32 }), []);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2027, 2), 28);
});

test('RP-27 daily series steps by its interval and honours skips', () => {
  assert.deepEqual(dailyOccurrences({ startDay: '2027-02-27', count: 4 }), ['2027-02-27', '2027-02-28', '2027-03-01', '2027-03-02']);
  assert.deepEqual(dailyOccurrences({ startDay: '2028-02-28', count: 3 }), ['2028-02-28', '2028-02-29', '2028-03-01'], 'leap day included');
  assert.deepEqual(dailyOccurrences({ startDay: '2027-01-01', count: 3, every: 3 }), ['2027-01-01', '2027-01-04', '2027-01-07']);
  assert.deepEqual(dailyOccurrences({ startDay: '2027-01-01', count: 3, skip: ['2027-01-02'] }), ['2027-01-01', '2027-01-03', '2027-01-04']);
  assert.deepEqual(dailyOccurrences({ startDay: '2027-01-01', count: 3, every: 0 }), []);
  assert.deepEqual(dailyOccurrences({ startDay: '2027-01-01', count: 53 }), []);
});
