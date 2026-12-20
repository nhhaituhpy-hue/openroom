import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as api from '../src/api-keys-client.ts';

test('create trims the name and requires distinct, explicit scopes and a finite whole number of days', () => {
  const now = 1_800_000_000_000;
  const read = ['rooms:read'];
  const draft = (name, scopes = read, days = '30') => api.keyDraft(name, scopes, days, now);
  assert.deepEqual(draft('  Lịch học  '), { name: 'Lịch học', scopes: read, expiresAt: now + 30 * 86400000 });
  for (const bad of ['', '  ', 'a\t', '\nname', 'pa\u007fth', 'x'.repeat(65)]) {
    assert.equal(draft(bad), 'invalid-name');
  }
  for (const bad of [[], [...read, ...read], ['rooms:admin'], ['rooms:read', '']]) {
    assert.equal(draft('a', bad), 'invalid-scopes');
  }
  for (const bad of ['', '0', '1.5', '-1', '1e2', '366', 'abc']) {
    assert.equal(draft('a', read, bad), 'invalid-expiry');
  }
  for (const days of [1, 365]) {
    const scopes = ['rooms:write', 'invites:write'];
    const name = 'a'.repeat(64);
    assert.deepEqual(draft(name, scopes, String(days)), { name, scopes, expiresAt: now + days * 86400000 });
  }
});

const draft = api.keyDraft('Calendar', ['rooms:read'], '7');
const key = { ...draft, id: 'k1', createdAt: Date.now(), lastUsedAt: null, revokedAt: null };
const event = { at: key.createdAt, keyId: key.id, action: 'create', result: 'ok' };

test('key client uses only explicit same-origin requests and retains only public list fields', async t => {
  const replies = [
    { keys: [{ ...key, extra: 'ignored' }], audit: [{ ...event, extra: 'ignored' }], extra: 'ignored' },
    { key, secret: 'fixture' }, { key: { ...key, id: 'k2' }, secret: 'replacement' }, {},
  ];
  const spy = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, ...replies.shift() }));
  assert.deepEqual(await api.listKeys(), { keys: [key], audit: [event] });
  assert.equal(await api.createKey(draft), 'fixture');
  assert.equal(await api.rotateKey(key.id), 'replacement');
  await api.revokeKey(key.id);
  assert.deepEqual(spy.mock.calls.map(({ arguments: [url, init] }) => {
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.headers['X-OpenRoom'], '1');
    if (init.body) assert.equal(init.headers['Content-Type'], 'application/json');
    return [url, init.method, init.body && JSON.parse(init.body)];
  }), [
    ['/api/admin/keys', 'GET', undefined], ['/api/admin/keys', 'POST', draft],
    ['/api/admin/keys/k1/rotate', 'POST', {}], ['/api/admin/keys/k1', 'DELETE', undefined],
  ]);
});

test('malformed and unsuccessful responses never confirm a write or yield an unusable list', async t => {
  const replies = [Response.json({ ok: true, key }), Response.json({ ok: true, secret: '', key }),
    Response.json({ ok: true, key, secret: 'fixture' }, { status: 500 }), Response.json({ ok: false }),
    Response.json({ ok: true, keys: [{ ...key, id: '..' }], audit: [] }),
    Response.json({ ok: true, keys: [key], audit: [{ ...event, at: null }] }),
    Response.json({ error: 'invalid-expiry' }, { status: 400 })];
  const spy = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  await assert.rejects(api.createKey(draft));
  await assert.rejects(api.rotateKey('k1'));
  await assert.rejects(api.createKey(draft));
  await assert.rejects(api.revokeKey('k1'));
  await assert.rejects(api.listKeys());
  await assert.rejects(api.listKeys());
  await assert.rejects(api.createKey(draft), err => err === 'invalid-expiry');
  await assert.rejects(api.revokeKey('..'));
  await assert.rejects(api.rotateKey(''));
  assert.equal(spy.mock.callCount(), 7);
});

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('settings next to mail: read only by default, localized guidance immediately after each control', async () => {
  assert.ok(/id="mail-settings"[^>]*><\/section>\s*<section id="api-keys"/.test(read('../admin.html')));
  const { template, messages } = await import('../src/api-keys-view.ts');
  const controls = [...template.matchAll(/<input\b([^>]+)>\s*<small ([^>]+)>/g)];
  assert.equal(controls.length, 6);
  assert.ok(controls.some(([, tag]) => tag.includes('value="schedule:publish"') && !tag.includes('checked')));
  assert.equal(controls.filter(([_, tag]) => tag.includes('checked')).length, 1);
  for (const [, tag, hint] of controls) {
    const id = tag.match(/id="([^"]+)"/)[1];
    assert.ok(tag.includes(`aria-describedby="${id}-hint"`));
    assert.ok(hint.includes(`id="${id}-hint"`));
    if (tag.includes('checked')) assert.ok(tag.includes('value="rooms:read"'));
    const key = hint.match(/data-keys="([^"]+)"/)[1];
    for (const lang of ['en', 'vi']) assert.ok(messages[lang][key].length > 10);
  }
  for (const [, key] of template.matchAll(/data-keys="([^"]+)"/g)) {
    for (const lang of ['en', 'vi']) assert.ok(messages[lang][key], key);
  }
  assert.equal(messages.vi.title, 'Cài đặt → Khóa API');
});

test('a secret cannot reappear after dismissal or hiding, even when the write finishes late', () => {
  const field = { textContent: '' };
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    close() { assert.equal(field.textContent, ''); this.open = false; },
  };
  const display = api.oneTimeDisplay(dialog, field);
  const stale = display.begin();
  display.clear();
  assert.equal(stale('fixture'), false);
  assert.equal(dialog.open, false);
  assert.equal(field.textContent, '');
  const current = display.begin();
  assert.equal(current('fixture'), true);
  assert.equal(dialog.open, true);
  assert.equal(field.textContent, 'fixture');
  display.clear();
  assert.equal(field.textContent, '');
  assert.equal(dialog.open, false);
  assert.equal(current('fixture'), false);
});

test('admin binds the key panel after authentication; view changes clear one-time data', () => {
  const admin = read('../src/admin.ts');
  assert.ok(admin.includes('apiKeys.hide()'));
  assert.ok(admin.indexOf('apiKeys.show()') > admin.indexOf('if (cfg.error || !cfg.email)'));
  const ui = read('../src/api-keys.ts');
  for (const event of ['visibilitychange', 'pagehide', 'openroom:lang', 'dash-logout']) assert.ok(ui.includes(event));
  assert.ok(ui.includes("new URL('/mcp', location.origin)"));
  assert.doesNotMatch(ui + read('../src/api-keys-client.ts'), /console\.|localStorage|sessionStorage|location\.hash|insertAdjacentHTML/);
  assert.deepEqual(ui.match(/.*innerHTML.*/g)?.map(line => line.trim()), ['root.innerHTML = template;']);
});

test('key management activity and access failures switch languages; unknown tool identifiers remain literal', async () => {
  const { activityLabel } = await import('../src/api-keys-view.ts');
  assert.equal(activityLabel('create', 'vi'), 'Tạo khóa');
  assert.equal(activityLabel('rotate', 'en'), 'Rotate key');
  assert.equal(activityLabel('ok', 'vi'), 'Thành công');
  assert.equal(activityLabel('unauthorized', 'vi'), 'Không được phép');
  for (const opaque of ['rooms_list', 'constructor', '<em>']) assert.equal(activityLabel(opaque, 'en'), opaque);
});

test('reject non-renderable dates and duplicate scopes before drawing records', async t => {
  const bad = [{ ...key, expiresAt: Number.MAX_SAFE_INTEGER }, { ...key, scopes: ['rooms:read', 'rooms:read'] }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, keys: [bad.shift()], audit: [] }));
  await assert.rejects(api.listKeys());
  await assert.rejects(api.listKeys());
});

test('native confirmations start on cancel and return to a stable target after a list mutation', async () => {
  const { template } = await import('../src/api-keys-view.ts');
  assert.match(template, /id="key-confirm" aria-labelledby="key-question" aria-describedby="key-target key-warning"/);
  assert.match(template, /id="key-back"[^>]*autofocus/);
  assert.match(template, /id="key-title"[^>]*tabindex="-1"/);
  assert.ok(read('../src/api-keys.ts').includes("get('title').focus()"));
});

test('publishing requires an explicit schedule grant and room write access', () => {
  const grant = 'schedule:publish';
  assert.equal(api.keyDraft('Planner', [grant], '7'), 'invalid-scopes');
  const scopes = ['rooms:write', grant];
  assert.deepEqual(api.keyDraft('Planner', scopes, '7').scopes, scopes);
});
