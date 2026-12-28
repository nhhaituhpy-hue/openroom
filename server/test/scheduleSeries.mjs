import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, parseDay, seriesKey, weeklyOccurrences, weekdayOf } from '../dist/scheduleSeries.js';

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
