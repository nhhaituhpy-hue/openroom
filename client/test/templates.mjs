import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readTemplates } from '../src/templates-model.ts';

test('RP-30 templates: save a room, apply one as a new room, delete one — ordinary settings only', () => {
  const list = readTemplates({ templates: [
    { id: 'tpl-1', name: 'Lớp 45 phút', waitingRoom: true, durationMinutes: 45, audience: 'Học sinh', important: true, createdAt: 5 },
    { id: 'tpl-2', name: 'Họp', waitingRoom: false, durationMinutes: 60, createdAt: 1 },
    null, { id: 'x' },
  ] });
  assert.equal(list.length, 2);
  assert.equal(list[0].waitingRoom, true);
  assert.equal(list[0].important, true);
  assert.equal(list[1].audience, undefined);
  for (const bad of [null, {}, { templates: 'x' }]) assert.equal(readTemplates(bad), null);

  const view = readFileSync(new URL('../src/templates-view.ts', import.meta.url), 'utf8');
  assert.ok(view.includes("fetch('/api/templates',") && view.includes("method: 'POST'") && view.includes('JSON.stringify({ roomId, name: name.trim() })'));
  assert.ok(view.includes("fetch('/api/templates/apply'") && view.includes('JSON.stringify({ id: tpl.id, name: trimmed })'));
  assert.ok(view.includes('/api/templates/${encodeURIComponent(tpl.id)}') && view.includes("method: 'DELETE'"));
  assert.ok(view.includes("window.confirm(t('tpl.deleteConfirm'") && view.includes("window.prompt(t('tpl.namePrompt'"));
  assert.ok(view.includes('li.append(label, use, del)') && view.includes('label.textContent ='), 'rows are text, never markup');
  // the template list is filled from the server, not from the room row
  assert.ok(view.includes('void refresh()') && view.includes('rooms?.addEventListener'));
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['templates', 'tpl-list', 'tpl-status']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('data-i18n="tpl.description"'));
  const admin = readFileSync(new URL('../src/admin.ts', import.meta.url), 'utf8');
  assert.ok(admin.includes('data-template="${esc(r.roomId)}"') && admin.includes('initTemplates()'));
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['tpl.title', 'tpl.description', 'tpl.use', 'tpl.deleteConfirm', 'tpl.failed']) assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} in both languages`);
  const server = readFileSync(new URL('../../server/src/httpApi.ts', import.meta.url), 'utf8');
  assert.ok(server.includes("if (method === 'DELETE' && path.startsWith('/api/templates/'))"));
  const at = server.indexOf("if (method === 'DELETE' && path.startsWith('/api/templates/'))");
  assert.ok(server.slice(at - 600, at).includes("if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' })"), 'admin only');
});
