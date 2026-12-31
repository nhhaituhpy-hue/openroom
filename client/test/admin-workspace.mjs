import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const html = read('admin.html');
const [entry, dashboard] = html.split('id="dash-view" class="hidden"');

// Anchors must survive rendering the room list, settings, chart and recording library.
test('the signed-in index reaches each group in reading order, outside replaceable content', () => {
  const groups = {
    'admin-overview': ['owner-greeting', 'owner-enroll', 'admin-room', 'stat-rooms', 'stat-live', 'stat-peers', 'stat-email'],
    'admin-meetings': ['dash-rooms', 'templates', 'dash-sessions', 'analytics-chart'],
    'dash-recordings': ['library-filters', 'library-player', 'library-groups', 'library-pages'],
    'admin-access': ['departments', 'dash-config', 'branding', 'mail-settings', 'api-keys', 'protection-settings'],
    'admin-storage': ['drive-settings', 'storage-policy', 'disk-space', 'resources', 'usage'],
    'admin-integrations': ['ai-settings', 'gw-settings', 'webhook'],
    'admin-data': ['config-backup', 'config-restore', 'privacy-section', 'download-audit', 'project-guide'],
  };
  assert.doesNotMatch(entry, /admin-index|project-guide/);
  const nav = dashboard.match(/<nav id="admin-index"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(nav, 'dashboard section index is missing');
  const links = [...nav.matchAll(/href="#([\w-]+)"/g)].map(match => match[1]);
  assert.deepEqual(links, Object.keys(groups));
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size, 'IDs must be unique');
  let prev = ids.indexOf('admin-index');
  for (const [group, controls] of Object.entries(groups)) {
    assert.match(dashboard, new RegExp(`<section [^>]*id="${group}"[^>]*tabindex="-1"`));
    for (const id of [group, ...controls]) {
      const position = ids.indexOf(id);
      assert.ok(position > prev, `${id} missing or out of order`);
      prev = position;
    }
  }
});

test('room actions open independently of the closed Drive disclosure', () => {
  const start = html.indexOf('<details id="drive-settings"');
  const end = html.indexOf('id="drive-status"', start);
  assert.ok(start >= 0 && end > start);
  for (const id of ['attendance-dialog', 'documents-dialog', 'reminder-dialog']) {
    const position = dashboard.indexOf(`<dialog id="${id}"`);
    assert.ok(position >= 0, id);
    assert.ok(!html.slice(start, end).includes(`id="${id}"`), `${id} would open invisibly inside Drive`);
  }
});

test('the section index has a bilingual keyboard disclosure and a single current destination', () => {
  const admin = read('src/admin.ts');
  assert.equal(dashboard.match(/aria-current="location"/g)?.length, 1);
  assert.ok(dashboard.includes('aria-expanded="false" aria-controls="admin-links"'));
  const labels = new Set([...dashboard.matchAll(/data-admin-label="([^"]+)"/g)].map(m => m[1]));
  assert.ok(labels.size > 0);
  for (const name of labels) {
    const pair = admin.match(new RegExp(`\\b${name}: \\{ en: '([^']+)', vi: '([^']+)'`));
    assert.ok(pair && pair[1] !== pair[2], `missing English/Vietnamese labels for ${name}`);
  }
  assert.ok(admin.includes("'Escape'"));
  assert.ok(admin.indexOf("import './admin-workspace.css'") > admin.indexOf("import './style.css'"));
});

test('password entry and setup stay private, with a matching brand and accessible errors', () => {
  for (const id of ['setup-view', 'login-view']) {
    const view = entry.split(`id="${id}"`)[1].split('<!--')[0];
    assert.ok(view.startsWith(' class="join-screen hidden"'));
    assert.ok(view.includes('class="brand-mark" data-icon="door"'), id);
    assert.ok(view.includes('role="alert"'));
  }
  assert.ok(dashboard.includes('class="brand-mark" data-icon="door"'));
  assert.ok(!html.includes('class="brand-mark" data-icon="video"'));
});

test('the gateway editor shares the AI panel layout and keeps its own hidden, secret fields', () => {
  const gw = dashboard.match(/<section id="gw-settings"[\s\S]*?<\/section>/)?.[0];
  assert.ok(gw?.includes('class="admin-section ai-panel" hidden'));
  assert.ok(gw.includes('class="section-head"'));
  assert.ok(gw.includes('aria-expanded="false" aria-controls="gw-editor"'));
  assert.match(gw, /id="gw-key"[^>]+type="password" autocomplete="off"/);
  assert.ok(gw.includes('id="gw-editor" hidden'));
});

test('wide tables scroll within named regions without losing their column headers', () => {
  for (const [id, label] of [['usage-rows', 'usage-title'], ['attend-rows', 'attend-title']]) {
    const region = dashboard.split(`id="${id}"`)[0].split('<div class="admin-table"').at(-1);
    assert.ok(region.startsWith(` role="region" aria-labelledby="${label}" tabindex="0">`), id);
    assert.equal(region.match(/<th\b/g)?.length, 6);
  }
});

test('room controls wrap as one action group instead of leaving Close detached below another row', () => {
  const source = read('src/admin.ts');
  const actions = source.match(/<div class="room-actions">([\s\S]*?)<\/div>/)?.[1];
  assert.ok(actions, 'the row has no action group');
  for (const action of ['copy', 'reminder', 'documents', 'template', 'attendance', 'close']) {
    assert.ok(actions.includes(`data-${action}=`), action);
  }
});
