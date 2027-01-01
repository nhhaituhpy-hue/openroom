import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const tokens = {paper:'#f8f8f6',surface:'#ffffff',ink:'#0e101f',accent:'#2b45e3'};
for (const path of ['client/src/style.css','site/site.css']) {
  test(`${path}: shared OpenRoom defaults and local font`, () => {
    const css = read(path);
    for (const [key,hex] of Object.entries(tokens)) {
      assert.equal(css.match(new RegExp(`--${key}\\s*:\\s*(#[0-9a-f]{6})\\s*;`,'i'))?.[1].toLowerCase(), hex, key);
    }
    assert.ok(css.includes('Inter Variable'));
    assert.doesNotMatch(css,/url\(\s*['"]?https?:/);
  });
}
test('the join choices expose the selected form and keep the translation panel separate', () => {
  const page = read('client/index.html');
  for (const mode of ['guest','host']) {
    const button = page.match(new RegExp(`<button[^>]*id="tab-${mode}"[^>]*>`))?.[0];
    assert.ok(button.includes(`aria-controls="${mode}-form"`) && button.includes(`aria-pressed="${mode==='guest'}"`));
  }
  for (const id of ['caption-overlay','captions-panel','transcript-panel','asr-translate-lang','asr-translate-download','toggle-captions']) {
    assert.equal(page.split(`id="${id}"`).length,2,id);
  }
});

test('room tools cannot cover the admission queue or the video by default', () => {
  const page = read('client/index.html');
  const dock = page.split('<footer class="controls">')[1].split('</footer>')[0];
  assert.ok(dock.includes('aria-controls="tools-panel"'));
  const tray = page.split('<aside id="tools-panel" class="side-panel hidden"')[1].split('</aside>')[0];
  for (const id of ['board-panel','poll-panel','agenda-panel','links-panel','qa-panel','audio-options','reactions']) {
    assert.ok(!dock.includes(`id="${id}"`), id);
    assert.ok(tray.includes(`id="${id}"`), id);
  }
});

test('switching language does not replace a live microphone, reaction SVG or an uploaded logo', () => {
  const i18n = read('client/src/i18n.ts');
  const apply = i18n.slice(i18n.indexOf('function applyStatic()'), i18n.indexOf('function setLang('));
  for (const item of ['#mic-btn', '.reaction-btn', '.brand-logo']) assert.ok(apply.includes(item), item);
});

test('the approval queue precedes the collapsed breakout controls', () => {
  const html = read('client/index.html');
  const group = html.indexOf('<details id="groups-section"');
  assert.ok(group > html.indexOf('id="people-list"'));
  assert.ok(html.slice(group).split('</details>')[0].includes('id="groups-title"'));
  assert.ok(!read('client/src/session.css').includes('.board-panel {position:fixed'));
});

test('in-flow notices use the space left by the drawer even when the filmstrip clips a share', () => {
  const css = read('client/src/style.css');
  const slot = css.match(/\.meeting-body:not\(\.resting\):has\(([^{}]+)\)\s*>\s*\.toasts:not\(:empty\)\s*\{([^}]*)\}/);
  assert.ok(slot);
  assert.deepEqual(slot[1].split(/,\s*/), ['#gallery-controls:not([hidden])', '.tile.screen']);
  assert.match(slot[2], /position:\s*static/);
  assert.match(slot[2], /^\s*width:\s*min\(440px,\s*calc\(100% - 24px\)\)/m);
});

test('mobile drawers leave a scrollable slot for notices instead of hiding them', () => {
  const css = read('client/src/style.css');
  assert.ok(!/\.has-panel[^{}]*\.toasts[^{}]*\{[^}]*(?:visibility:\s*hidden|display:\s*none)/.test(css));
  const slot = css.match(/\.meeting-body\.has-panel > \.toasts\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(slot, /position:\s*static/);
  assert.match(slot, /grid-auto-rows:\s*max-content/);
  assert.match(slot, /max-height:/);
  assert.match(slot, /overflow-y:\s*auto/);
  assert.match(slot, /pointer-events:\s*auto/);
});

test('mobile drawers share space with breakout actions and live caption controls', () => {
  const html = read('client/index.html');
  const body = html.split('id="meeting-body"')[1].split(/<\/div>\s*<\/div>\s*<div id="captions-panel"/)[0];
  for (const id of ['group-invite', 'group-accept', 'group-decline', 'group-bar', 'captions-bar', 'captions-off', 'caption-layer']) {
    assert.ok(body.includes(`id="${id}"`), id);
  }
  assert.ok(body.split('</main>')[0].includes('id="caption-overlay"'));
  assert.ok(body.indexOf('id="captions-bar"') > body.lastIndexOf('</aside>'));
  const css = read('client/src/style.css');
  const updates = css.match(/\.meeting-body\.has-panel > :is\(([^)]*\.group-invite[^)]*)\)\s*\{([^}]*)\}/);
  for (const selector of ['.group-bar', '.group-invite', '.caption-layer']) {
    assert.ok(updates?.[1].includes(selector), selector);
  }
  assert.match(updates[2], /position:\s*static/);
  assert.match(updates[2], /transform:\s*none/);
  const panel = css.match(/\.meeting-body\.has-panel > \.side-panel\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(panel, /position:\s*relative/);
  assert.match(panel, /height:\s*auto/);
  assert.match(panel, /flex:\s*1/);
  assert.match(panel, /order:\s*1/);
});

test('mobile drawer swipes chain from lists through panels but stop at the meeting body', () => {
  const css = read('client/src/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const mobile = [...css.matchAll(/@media\s*\(max-width:\s*720px\)\s*\{([\s\S]*?)^\}/gm)]
    .map(([, body]) => body).join('\n');
  const scrollY = new Map();
  for (const [, selectors, value] of mobile.matchAll(/([^{}]+)\{[^{}]*overscroll-behavior-y:\s*(\w+)/g)) {
    for (const selector of selectors.split(',')) scrollY.set(selector.trim(), value);
  }
  const body = '.meeting-body.has-panel';
  // The ID-specific rules must beat the later panel shorthands.
  for (const suffix of ['', '#people-panel', '#transcript-panel', ' .people-list', ' .chat-log', ' .tool-list', ' .transcript-log']) {
    const selector = `${body} > .side-panel${suffix}`;
    assert.equal(scrollY.get(selector), 'auto', selector);
  }
  assert.equal(scrollY.get(body), 'contain', body);
});
