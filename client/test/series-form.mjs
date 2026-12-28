import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { addDays, dailyDays, daysInMonth, monthlyDays, newSeriesId, parseDay, weeklyDays, weekdayOf } from '../src/series-form.ts';

test('RP-25 the preview lists the same days as the server rule', () => {
  assert.equal(weekdayOf('2027-01-04'), 1);
  assert.deepEqual(weeklyDays('2027-01-04', 1, 4, ['2027-01-18']), ['2027-01-04', '2027-01-11', '2027-01-25', '2027-02-01']);
  assert.deepEqual(weeklyDays('2027-01-06', 1, 2), ['2027-01-11', '2027-01-18']);
  assert.deepEqual(weeklyDays('2027-12-20', 1, 3), ['2027-12-20', '2027-12-27', '2028-01-03']);
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(parseDay('2027-02-30'), undefined);
  assert.deepEqual(weeklyDays('2027-01-04', 1, 53), []);
});

test('RP-25 one id per preview keeps a double press from booking twice', () => {
  const a = newSeriesId();
  const b = newSeriesId();
  assert.match(a, /^series-[0-9a-f]{16}$/);
  assert.notEqual(a, b);
  const home = readFileSync(new URL('../src/home.ts', import.meta.url), 'utf8');
  assert.ok(home.includes('seriesId = newSeriesId();'), 'a new id only when the dialog opens');
  assert.ok(home.includes("api<{ created?: string[]; error?: string }>('/api/series'"), 'it posts to the series endpoint');
  assert.ok(home.includes('seriesId, name, repeat,') && home.includes('weekday: Number(seriesWeekday.value), startDay: seriesStart.value'), 'the preview id is reused on save');
  assert.ok(home.includes('return box && !box.checked;'), 'an unticked day is sent as a skip');
  assert.ok(home.includes('count: days.length - skip.length,'), 'it asks for exactly the ticked days');
});

test('RP-27 the preview mirrors the daily and monthly rules, month ends included', () => {
  assert.deepEqual(monthlyDays('2027-01-31', 5), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  assert.deepEqual(monthlyDays('2028-01-31', 3), ['2028-01-31', '2028-02-29', '2028-03-31'], 'leap year');
  assert.deepEqual(monthlyDays('2027-11-30', 3, undefined, ['2027-12-30']), ['2027-11-30', '2028-01-30', '2028-02-29']);
  assert.deepEqual(dailyDays('2028-02-28', 3), ['2028-02-28', '2028-02-29', '2028-03-01']);
  assert.deepEqual(dailyDays('2027-01-01', 3, 3), ['2027-01-01', '2027-01-04', '2027-01-07']);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2027, 2), 28);
  const home = readFileSync(new URL('../src/home.ts', import.meta.url), 'utf8');
  assert.ok(home.includes("repeat === 'daily'") && home.includes("repeat === 'monthly'"), 'the dialog follows the chosen repeat');
  assert.ok(home.includes("...(repeat === 'monthly' ? { dayOfMonth: dom } : {})"), 'the month day is sent only for a monthly series');
});
