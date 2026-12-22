import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { oneTimeDisplay } from '../src/api-keys-client.ts';
import { mailbox } from '../src/adminFields.ts';

import * as api from '../src/departments-client.ts';
const department = { id: 'd', name: 'Design', disabled: false };
const account = { id: 'a', name: 'An', role: 'host', departmentId: 'd', email: 'an@example.com', disabled: false, pending: false };
const directory = { revision: 7, managed: false, accounts: [account], departments: [department], audit: [] };

test('directory reads require admin access; revision-bound writes use cookie and CSRF guard, not redirects or cached responses', async t => {
  assert.equal(typeof api.readDirectory, 'function');
  const replies = [Response.json(directory), Response.json({ ok: true }), new Response('', { status: 401 }),
    Response.json({ error: 'stale-directory' }, { status: 409 }), Response.json({}), Response.json({ ...directory, revision: null })];
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const policy = { action: 'policy', managed: true };
  assert.deepEqual(await api.readDirectory(), directory);
  await api.saveChange(directory.revision, policy);
  await assert.rejects(api.readDirectory(), e => e === 'unauthorized');
  await assert.rejects(api.saveChange(7, policy), e => e === 'stale-directory');
  await assert.rejects(api.saveChange(7, policy));
  await assert.rejects(api.readDirectory());
  for (const { arguments: [url, init] } of fetch.mock.calls) {
    assert.equal(url, '/api/admin/directory');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['X-OpenRoom'], '1');
    if (init.method === 'POST') assert.deepEqual(JSON.parse(init.body), { revision: 7, ...policy });
  }
});

test('account and department drafts validate fields, trim names and never submit editable email or department on update', () => {
  assert.equal(typeof api.draft, 'function');
  const input = { ...account, name: '  An ', role: 'manager' };
  const draft = (fields, existing) => api.draft('account', directory, { ...input, ...fields }, mailbox, existing);
  assert.deepEqual(draft({}), { action: 'account', name: 'An', email: account.email, departmentId: 'd', role: 'manager' });
  assert.deepEqual(draft({ email: 'other', departmentId: 'x' }, account), { action: 'account', id: 'a', name: 'An', role: 'manager' });
  for (const name of [' ', 'x'.repeat(81), 'x\ny']) assert.equal(draft({ name }), 'invalid-name');
  assert.equal(draft({ email: 'a@b' }), 'invalid-email');
  assert.equal(draft({ role: 'admin' }), 'invalid-role');
  assert.equal(draft({ departmentId: 'x' }), 'invalid-department');
  const disabled = { ...department, disabled: true };
  assert.equal(api.draft('account', { ...directory, departments: [disabled] }, input, mailbox), 'invalid-department');
  assert.deepEqual(api.draft('department', directory, input, mailbox), { action: 'department', name: 'An' });
  assert.deepEqual(api.draft('department', directory, input, mailbox, disabled), { action: 'department', id: 'd', name: 'An', disabled: true });
});

test('creation and reset require a valid single-use fragment; other actions cannot surface a secret', async t => {
  assert.equal(typeof api.activationLink, 'function');
  const token = 'a'.repeat(64);
  const expiresAt = Date.now() + 86400000;
  const issued = { ok: true, activationToken: token, expiresAt };
  const replies = [issued, issued, issued, {}, { ...issued, activationToken: 'bad' }, { ...issued, expiresAt: 0 }];
  t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  const create = api.draft('account', directory, account, mailbox);
  const reset = { action: 'reset', id: account.id };
  for (const change of [create, reset]) {
    const result = await api.saveChange(7, change);
    const url = new URL(api.activationLink('https://example.com', result));
    assert.equal(url.pathname, '/home');
    assert.equal(url.search, '');
    assert.ok(url.hash === '#activate=' + token);
    assert.equal(result.expiresAt, expiresAt);
  }
  assert.ok(await api.saveChange(7, { action: 'revoke', id: account.id }) === undefined);
  for (let i = 0; i < 3; i++) await assert.rejects(api.saveChange(7, reset));
});

test('handover strips invitation material, excludes ineligible rooms and owners, posts both owner ids and revision', async t => {
  assert.equal(typeof api.readRooms, 'function');
  const room = { name: 'Plans', ownerId: 'a', departmentId: 'd', roomId: 'r' };
  const raw = { ...room, inviteCode: 'ignored', peers: 0, clock: { since: null } };
  const forbidden = [{ departmentId: undefined }, { ownerId: undefined }, { peers: 1 }, { publicSchedule: true },
    { e2ee: 'protected' }, { clock: { since: 1 } }, { clock: { since: null, pause: {} } }];
  const rooms = [raw, ...forbidden.map(p => ({ ...raw, ...p }))];
  const fetch = t.mock.method(globalThis, 'fetch', async (_, init) => Response.json(init.method === 'GET' ? { rooms } : { ok: true }));
  assert.deepEqual(await api.readRooms(), [room]);
  const recipient = { ...account, id: 'b' };
  const others = [{ disabled: true }, { pending: true }, { departmentId: 'other' }].map(p => ({ ...account, id: 'c', ...p }));
  const data = { ...directory, accounts: [account, recipient, ...others] };
  assert.deepEqual(api.recipients(room, data), [recipient]);
  assert.deepEqual(api.recipients(room, { ...data, departments: [{ ...department, disabled: true }] }), []);
  await api.saveChange(7, { action: 'transfer', room, ownerId: 'b' });
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/rooms');
  const [url, init] = fetch.mock.calls[1].arguments;
  assert.equal(url, '/api/rooms/r/transfer');
  assert.deepEqual(JSON.parse(init.body), { revision: 7, ownerId: 'b', expectedOwnerId: 'a' });
});

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
test('password login checks cookie identity and sends hosts home without loading administrator APIs', async () => {
  const { runInNewContext } = await import('node:vm');
  const { stripTypeScriptTypes } = await import('node:module');
  const source = read('../src/admin.ts').match(/async function passwordLogin\(\)[\s\S]*?\n}/)[0];
  for (const role of ['host', 'admin', undefined]) {
    const calls = [];
    const login = runInNewContext(`(${stripTypeScriptTypes(source)})`, {
      $: () => ({ classList: { contains: () => false } }), checkFields: () => true,
      loginEmail: { input: { value: account.email } }, loginPassword: { input: {} },
      api: async url => { calls.push(url); return url.endsWith('/me') ? { role } : { ok: true }; },
      loadDashboard: () => calls.push('dashboard'), location: { replace: url => calls.push(url) },
      showError: () => calls.push('error'), t: s => s,
    });
    await login();
    assert.deepEqual(calls, ['/api/auth/password', '/api/auth/me', role === 'host' ? '/home' : role === 'admin' ? 'dashboard' : 'error']);
  }
});

test('native directory forms provide EN/VI labels, adjacent examples and accessible confirmations', async () => {
  const view = await import('../src/departments-view.ts');
  assert.equal(typeof view.template, 'string');
  const { template, words } = view;
  const fields = [...template.matchAll(/<(?:input|select) id="([^"]+)"[^>]*>(?:[^<]*(?:<option[^>]*><\/option>)*<\/select>)?\s*<small id="\1-hint" data-dir="([^"]+)"/g)];
  assert.equal(fields.length, 6);
  assert.equal(fields.length, template.match(/<(?:input|select)\b/g).length);
  for (const [html, id, hint] of fields) {
    assert.ok(template.includes(`for="${id}"`));
    assert.ok(html.includes(`aria-describedby="${id}-hint"`));
    assert.match(words[hint][0], /^Example:/);
    assert.match(words[hint][1], /^Ví dụ:/);
  }
  for (const [, key] of template.matchAll(/data-dir="([^"]+)"/g)) assert.ok(words[key]?.[0] && words[key]?.[1], key);
  assert.deepEqual(words.title, ['Accounts & Departments', 'Tài khoản & Bộ phận']);
  assert.match(template, /id="dir-cancel"[^>]*autofocus/);
  assert.match(template, /<dialog id="dir-result" aria-labelledby=/);
});

test('activation is shown once, cleared on dismissal, and never redisplayed by late responses', () => {
  assert.equal(typeof oneTimeDisplay, 'function');
  const field = { textContent: '' };
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const display = oneTimeDisplay(dialog, field);
  const show = display.begin();
  assert.ok(show('first'));
  assert.equal(field.textContent, 'first');
  assert.equal(show('again'), false);
  display.clear();
  assert.equal(dialog.open, false);
  assert.equal(field.textContent, '');
  const late = display.begin();
  display.clear();
  assert.equal(late('late'), false);
  assert.equal(field.textContent, '');
});

test('admin mounts only after auth and invalidates pending directory requests and activation display on departure', () => {
  const admin = read('../src/admin.ts');
  assert.ok(admin.indexOf('departments.show()') > admin.indexOf('if (cfg.error || !cfg.email)'));
  assert.ok(admin.includes('departments.hide()'));
  assert.match(read('../admin.html'), /id="departments"[^>]+hidden/);
  const ui = read('../src/departments.ts');
  for (const event of ['pagehide', 'visibilitychange', 'dash-logout', 'openroom:lang']) assert.ok(ui.includes(event));
  assert.match(ui, /oneTimeDisplay\(result, link\)/);
  assert.match(ui, /navigator\.clipboard\.writeText\(link.textContent\)/);
  assert.doesNotMatch(ui, /console\.|(?:local|session)Storage|location\.hash/);
  assert.deepEqual(ui.match(/.*innerHTML.*/g).map(line => line.trim()), ['root.innerHTML = template;']);
  for (const action of ['policy', 'account', 'department', 'transfer', 'revoke', 'lock', 'reset']) assert.ok(ui.includes(`'${action}'`));
});

test('rechecking an open editor rejects a switched host session without any admin request', async t => {
  assert.equal(typeof api.checkAdmin, 'function');
  const replies = [{ role: 'admin' }, { role: 'host' }, {}];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(replies.shift()));
  await api.checkAdmin();
  await assert.rejects(api.checkAdmin(), e => e === 'unauthorized');
  await assert.rejects(api.checkAdmin(), e => e === 'unauthorized');
  assert.ok(fetch.mock.calls.every(c => c.arguments[0] === '/api/auth/me'));
});

test('activity log localizes account events and shows both owners without disclosing credentials', async () => {
  const { runInNewContext } = await import('node:vm');
  const { stripTypeScriptTypes } = await import('node:module');
  const { words } = await import('../src/departments-view.ts');
  const ui = read('../src/departments.ts');
  const draw = ui.match(/  function draw\(\) \{[\s\S]*?\n  }/)[0];
  const recipient = { ...account, id: 'b', name: 'Minh', email: 'minh@example.com' };
  const data = { ...directory, accounts: [account, recipient], audit: [
    { action: 'unlock', target: 'a' }, { action: 'change-password', target: 'b' },
    { action: 'transfer', target: 'room', fromOwnerId: 'a', toOwnerId: 'b', activationToken: 'private-value' },
    { action: 'transfer', target: 'old-room' },
    { action: 'transfer', target: 'other', fromOwnerId: 'former-id', toOwnerId: 'b' },
  ] };
  for (const [locale, unlock, password, previous, next] of [
    [0, 'Unlock', 'Password change', 'Previous owner', 'New owner'],
    [1, 'Mở khóa', 'Đổi mật khẩu', 'Chủ phòng trước', 'Chủ phòng mới'],
  ]) {
    const rows = [];
    const element = () => ({});
    runInNewContext(stripTypeScriptTypes(`${ui.slice(ui.indexOf('const known ='), ui.indexOf('type View'))}
      ${draw}; draw();`), {
      words, data, view: 'audit', text: key => words[key][locale],
      label() {}, get: element, btn: () => ({ setAttribute() {} }), list: { replaceChildren() {} },
      node: element, date() {}, departmentName: id => id, row: (name, detail) => rows.push([name, detail]),
    });
    assert.equal(rows[0][0], unlock);
    assert.equal(rows[1][0], password);
    assert.equal(rows[2][1], `room · ${previous}: An · an@example.com · ${next}: Minh · minh@example.com`);
    assert.equal(rows[3][1], 'old-room');
    assert.ok(rows[4][1].includes(`${previous}: former-id`));
    assert.ok(!JSON.stringify(rows).includes('private-value'));
  }
});

test('activation dialog offers a named corner close and explains that closing does not revoke the link', async () => {
  const { template, words } = await import('../src/departments-view.ts');
  const dialog = template.match(/<dialog id="dir-result"[\s\S]*?<\/dialog>/)[0];
  assert.ok(dialog.includes('id="dir-close"'), 'missing close control in activation header');
  assert.match(dialog, /<button type="button" id="dir-close"[^>]*aria-labelledby="dir-clear"[^>]*>\s*<span data-icon="x"/);
  assert.match(dialog, /id="dir-clear" data-dir="clear"/);
  assert.deepEqual(words.clear, ['Close', 'Đóng']);
  assert.match(words.private[0], /does not revoke the link/);
  assert.match(words.private[1], /không làm mất hiệu lực liên kết/);
});
