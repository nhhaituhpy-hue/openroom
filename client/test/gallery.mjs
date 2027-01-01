import assert from 'node:assert/strict';
import test from 'node:test';
import { galleryPage, spotlightPlan } from '../src/stage.ts';

const peers = [
  { id: 'host', role: 'host', joinedAt: 1 },
  ...Array.from({ length: 8 }, (_, i) => ({
    id: String(i), role: 'guest', joinedAt: i + 2, canSpeak: i === 7, hasVideo: i === 7,
  })),
  { id: 'cohost', role: 'host', joinedAt: 10 },
];

test('the first page includes listeners in join order, not camera or speaker order', () => {
  const page = galleryPage(peers, 0, 6);
  assert.deepEqual(page.guests.map(p => p.id), ['0', '1', '2', '3', '4', '5']);
  assert.equal(page.pages, 2);
  assert.equal(page.index, 0);
  const next = galleryPage(peers, 1, 6);
  assert.deepEqual(next.guests.map(p => p.id), ['6', '7']);
  assert.equal(next.index, 1);
});

test('leaving guests clamp the last page; camera, hand and permission updates do not reshuffle it', () => {
  const roster = new Map(peers.map(p => [p.id, p]));
  const ids = index => galleryPage(roster.values(), index, 3).guests.map(p => p.id);
  assert.deepEqual(ids(2), ['6', '7']);
  roster.set('6', { ...roster.get('6'), canSpeak: true, hasVideo: true, handRaised: true });
  assert.deepEqual(ids(2), ['6', '7']);
  roster.delete('6');
  roster.delete('4');
  assert.deepEqual(ids(2), ['3', '5', '7']);
  assert.equal(galleryPage(roster.values(), 2, 3).index, 1);
  assert.deepEqual(ids(-1), ['0', '1', '2']);
  assert.deepEqual(galleryPage([], 2, 3), { index: 0, pages: 1, guests: [] });
});

test('more than six configured cameras still fit the ordinary narrow grid; lower budgets win', () => {
  const narrow = galleryPage(peers, 0, 9, 360);
  assert.equal(narrow.guests.length, 6);
  assert.equal(narrow.pages, 2);
  assert.equal(galleryPage(peers, 0, 9, 1100).guests.length, 8);
  assert.equal(galleryPage(peers, 0, 2, 1100).guests.length, 2);
  assert.equal(galleryPage(peers, 0, 2.5, 1100).pages, 4);
});

test('gallery controls start hidden, expose toggle state and have EN and VI labels', async () => {
  const { readFileSync } = await import('node:fs');
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const html = read('index.html');
  const labels = read('src/i18n.ts');
  const controls = html.match(/<div id="gallery-controls"[^>]*hidden[^>]*>([\s\S]*?)<\/div>/)?.[1];
  assert.ok(controls, 'gallery should not be visible before host admission');
  assert.match(controls, /id="toggle-gallery"[^>]*aria-pressed="false"/);
  assert.match(controls, /id="gallery-page"[^>]*aria-live="polite"/);
  for (const [id, key] of [['toggle-gallery', 'all'], ['gallery-prev', 'prev'], ['gallery-next', 'next']]) {
    assert.match(controls, new RegExp(`id="${id}"[^>]*data-i18n-title="gallery.${key}"`));
    assert.equal(labels.split(`'gallery.${key}':`).length, 3);
  }
  assert.ok(labels.includes("'gallery.all': 'All participants'"));
  assert.ok(labels.includes("'gallery.all': 'Tất cả'"));
});

test('a short landscape stage keeps the shared slide and filmstrip side by side', () => {
  for (const [w, h] of [[548, 145], [647, 200], [460, 68]]) {
    const { main, slots } = spotlightPlan(w, h, 8, true, 16 / 9);
    assert.ok(main.w > 0 && main.h >= h - 1, 'do not spend the last 84 pixels on a row below');
    assert.ok(slots.length > 0);
    for (const slot of slots) {
      assert.ok(slot.x >= main.x + main.w && slot.x + slot.w <= w + 0.01);
      assert.ok(slot.y >= 0 && slot.y + slot.h <= h + 0.01);
    }
  }
});

test('a portrait viewer uses the full slide width and still has room for the name and pin', () => {
  const { main, slots } = spotlightPlan(370, 638, 8, true, 16 / 9);
  assert.equal(main.w, 370);
  assert.ok(main.h >= (main.w - 8) * 9 / 16 + 48);
  assert.ok(slots.every(r => r.y >= main.y + main.h && r.y + r.h <= 638));
});
