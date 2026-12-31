import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('host and calendars share the door mark without changing the camera action', () => {
  for (const page of ['home', 'calendar', 'schedule']) {
    const html = read(`${page}.html`);
    const marks = html.match(/<span class="brand-mark"[^>]*>/g) ?? [];
    assert.ok(marks.length, page);
    for (const mark of marks) assert.match(mark, /data-icon="door"/, page);
  }
  assert.match(read('home.html'), /id="new-meeting"[^>]*><span class="ico" data-icon="video"/);
});

test('host status sections and room actions have distinct accessible names', () => {
  const home = read('src/home.ts');
  const html = read('home.html');
  assert.ok(home.includes('aria-labelledby="rooms-${status}"'));
  assert.ok(home.includes('<h2 id="rooms-${status}"'));
  assert.ok(home.includes('aria-label="${joinLabel}: ${name}"'));
  assert.ok(html.includes('aria-labelledby="confirm-title"'));
  assert.ok(html.includes('aria-describedby="confirm-body"'));
  assert.ok(html.includes('id="confirm-body"'));
  for (const id of ['schedule', 'series']) {
    const button = html.match(new RegExp(`<button id="${id}"[^>]*>`))?.[0];
    assert.ok(button?.includes('aria-haspopup="dialog"'), id);
  }
});

test('the recurring preview scrolls independently of its save and status controls', () => {
  const html = read('home.html');
  const series = html.match(/<form id="series-form"[\s\S]*?<\/form>/)?.[0];
  assert.ok(series?.includes('id="series-days"'));
  assert.match(series, /id="series-days"[^>]*><\/ul>\s*<\/div>\s*<div class="dialog-actions">\s*<p id="series-status" role="status">/);
  assert.match(series, /<button (?=[^>]*id="series-save")(?=[^>]*type="submit")/);
});

test('calendar navigation is labelled by its period and only the admin page offers occurrence controls', () => {
  for (const page of ['calendar', 'schedule']) {
    const html = read(`${page}.html`);
    assert.equal(html.match(/<nav\b/g)?.length, 1);
    assert.ok(html.includes('<nav aria-labelledby="period">'), page);
    assert.ok(html.includes('id="zone"'));
    assert.ok(html.includes('id="notice" role="status"'));
    assert.ok(html.includes('id="retry" hidden'));
  }
  assert.doesNotMatch(read('schedule.html'), /occurrence-dialog|href="\/(?:admin|home)|data-occurrence|data-join|data-qr/);
  assert.ok(read('calendar.html').includes('aria-describedby="occ-note"'));
});
