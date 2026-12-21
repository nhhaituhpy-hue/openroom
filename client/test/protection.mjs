import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const model = new URL('../src/protection-model.ts', import.meta.url);
const settings = { revision: 'rev1', enabled: true, burst: 20, roomLimit: 120, retrySeconds: 2,
  mode: 'auto', provider: 'altcha', siteKey: '', hasSecret: false };
const form = { enabled: true, burst: '20', roomLimit: '120', retrySeconds: '2',
  mode: 'auto', provider: 'altcha', siteKey: '', secret: '', clearSecret: false };

test('a protection edit carries its revision, independent CAPTCHA mode and strict whole-number limits', async () => {
  const { protectionDraft } = await import(model);
  const draft = changes => protectionDraft(settings, { ...form, ...changes });
  const { hasSecret, ...saved } = settings;
  assert.deepEqual(draft({ enabled: false, mode: 'always' }), { body: { ...saved, enabled: false, mode: 'always' } });
  for (const [field, min, max] of [['burst', 3, 200], ['roomLimit', 10, 2000], ['retrySeconds', 1, 60]]) {
    for (const n of [min, max]) assert.equal(draft({ burst: '3', roomLimit: '200', [field]: String(n) }).body[field], n);
    for (const n of ['', ' ', '1e1', '12.5', '12x', String(min - 1), String(max + 1)]) {
      assert.equal(draft({ [field]: n }).issues[field], field);
    }
  }
  assert.equal(draft({ roomLimit: '19' }).issues.roomLimit, 'belowBurst');
  assert.equal(draft({ roomLimit: '20' }).body.roomLimit, 20);
  assert.equal(draft({ mode: 'unknown' }).issues.mode, 'mode');
  assert.equal(draft({ provider: 'unknown' }).issues.provider, 'provider');
});

test('Turnstile requires both keys; replacement, preservation and explicit removal are distinct', async () => {
  const { protectionDraft } = await import(model);
  const siteKey = 'site_key-1'.repeat(2);
  const secret = 'X_-9'.repeat(8);
  const turnstile = { ...form, provider: 'turnstile', siteKey };
  const saved = { ...settings, hasSecret: true, siteKey, provider: 'turnstile', secret: 'never-return-this' };
  assert.deepEqual(protectionDraft(settings, { ...turnstile, siteKey: '' }).issues, { siteKey: 'siteKey', secret: 'secret' });
  for (const key of ['a'.repeat(19), 'x'.repeat(31), 'invalid.site.key']) {
    assert.equal(protectionDraft(saved, { ...turnstile, siteKey: key }).issues.siteKey, 'siteKey');
  }
  for (const key of ['x'.repeat(31), 'x'.repeat(129), secret + '!', ' '.repeat(32)]) {
    assert.equal(protectionDraft(saved, { ...turnstile, secret: key }).issues.secret, 'secret');
  }
  for (const size of [32, 128]) {
    const value = secret.repeat(26).slice(0, size);
    assert.equal(protectionDraft(settings, { ...turnstile, siteKey: 'x'.repeat(30), secret: value }).body.secret, value);
  }
  const { hasSecret, ...expected } = settings;
  assert.deepEqual(protectionDraft(saved, turnstile).body, { ...expected, provider: 'turnstile', siteKey });
  assert.equal(protectionDraft(saved, { ...turnstile, clearSecret: true }).issues.clearSecret, 'clearSecret');
  assert.deepEqual(protectionDraft(saved, { ...form, secret }).body, { ...expected, siteKey });
  assert.deepEqual(protectionDraft(saved, { ...form, clearSecret: true }).body, { ...expected, siteKey, clearSecret: true });
});

const stats = { blocked: 1, suspicious: 2, handshakes: 3, challenged: 4, verified: 5, failed: 6 };

test('refresh updates counters only, detects stale edits, and cannot revive a signed-out panel', async () => {
  const { protectionSession } = await import(model);
  const calls = [];
  const replies = [];
  const session = protectionSession((url, options) => {
    calls.push([url, options]);
    return replies.shift();
  });
  const next = { ...settings, revision: 'rev2', burst: 25 };
  replies.push({ settings, stats }, { settings: next, stats }, { settings: next, stats });
  assert.deepEqual(await session.load(), { settings, stats });
  assert.deepEqual(calls[0], ['/api/admin/protection', undefined]);
  assert.deepEqual(await session.load(), { stats, error: 'stale-protection' });
  assert.deepEqual(await session.load(true), { settings: next, stats });
  const pending = Promise.withResolvers();
  replies.push(pending.promise);
  const body = protectionBody(next);
  const update = session.save(body);
  assert.deepEqual(calls.at(-1), ['/api/admin/protection', { method: 'PUT', body }]);
  assert.equal(await session.save(body), undefined);
  assert.equal(await session.load(), undefined);
  assert.equal(calls.length, 4);
  session.clear();
  replies.push({ settings, stats });
  assert.deepEqual(await session.load(), { settings, stats });
  pending.resolve({ settings: next, stats });
  assert.equal(await update, undefined);
  replies.push({ settings, stats });
  assert.deepEqual(await session.load(), { stats });
});

function protectionBody({ hasSecret, ...body }) { return body; }

test('errors and incomplete responses never confirm a save or leak unrecognized response data', async () => {
  const { protectionSession } = await import(model);
  const replies = [{ settings: { ...settings, secret: 'hidden' }, stats }, { error: 'unauthorized' },
    { error: 'invalid-protection', field: 'roomLimit' }, { error: 'stale-protection' }, { error: 'storage' },
    {}, { settings, stats: { ...stats, failed: -1 } }, { settings: { ...settings, revision: '' }, stats }, null];
  const session = protectionSession(async () => {
    if (!replies.length) throw new Error('network');
    return replies.shift();
  });
  assert.deepEqual(await session.load(), { settings, stats });
  const save = () => session.save(protectionBody(settings));
  assert.equal((await save()).error, 'unauthorized');
  assert.deepEqual(await save(), { error: 'invalid-protection', field: 'roomLimit' });
  assert.equal((await save()).error, 'stale-protection');
  assert.equal((await save()).error, 'storage');
  for (let i = 0; i < 5; i++) assert.equal((await save()).error, 'unconfirmed');
});

test('the authenticated dashboard mounts and clears protection with the session', () => {
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
  const admin = read('../src/admin.ts');
  assert.ok(read('../admin.html').split('id="dash-view"')[1].includes('id="protection-settings"'));
  assert.ok(admin.indexOf('protection.show()') > admin.indexOf('if (cfg.error || !cfg.email)'));
  assert.match(admin, /protection\.clear\(\)/);
  assert.match(admin, /initProtection\(.*api, sessionExpired/);
});

test('all controls have linked bilingual examples and inline errors; no external widget on admin', async () => {
  const view = new URL('../src/protection-view.ts', import.meta.url);
  const { template, messages } = await import(view);
  for (const name of Object.keys(form)) {
    const [, tag, hint] = template.match(new RegExp(`(<(?:input|select) [^>]*id="protection-${name}"[^>]*>(?:[\\s\\S]*?</select>)??)\\s*(<small [^>]*>)`)) ?? [];
    assert.ok(tag, name);
    assert.ok(tag.includes(`aria-describedby="protection-${name}-example"`));
    assert.ok(tag.includes('aria-invalid="false"'));
    assert.ok(hint.includes(`id="protection-${name}-example"`));
    assert.ok(template.includes(`for="protection-${name}"`));
    assert.ok(template.includes(`id="protection-${name}-error"`));
    const key = hint.match(/data-protection="([^"]+)"/)[1];
    assert.match(messages.en[key], /^Example:/);
    assert.match(messages.vi[key], /^Ví dụ:/);
  }
  for (const [, key] of template.matchAll(/data-protection="([^"]+)"/g)) {
    for (const lang of ['en', 'vi']) assert.ok(messages[lang][key], key);
  }
  for (const name of Object.keys(stats)) assert.ok(template.includes(`id="protection-${name}"`));
  assert.match(template, /id="protection-secret"[^>]*type="password"/);
  assert.doesNotMatch(template, /<script|<iframe|https?:/);
});

// Bundle the real controller and replace only its DOM and API boundaries.
test('controller preserves a draft on refresh, focuses field errors, reloads stale revisions and wipes on expiry', async t => {
  const { build } = await import('vite');
  const { fileURLToPath } = await import('node:url');
  const [bundle] = await build({ root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false, envFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/protection.ts', formats: ['es'] } },
  });
  const code = bundle.output.find(entry => entry.type === 'chunk').code;
  const elements = new Map();
  let focused, expired = false;
  function get(id) {
    if (!elements.has(id)) elements.set(id, {
      id: `protection-${id}`, dataset: { error: `protection-${id}-error` }, value: '', checked: false,
      addEventListener() {}, reset() {}, focus() { focused = id; }, setAttribute(k, v) { this[k] = v; },
    });
    return elements.get(id);
  }
  const root = { hidden: true, querySelector: selector => get(selector.slice('#protection-'.length)), querySelectorAll: () => [] };
  for (const [key, value] of Object.entries({ localStorage: { getItem: () => 'vi' },
    document: { getElementById: get, addEventListener() {} } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const { initProtection } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  const replies = [{ settings, stats }], calls = [];
  const panel = initProtection(root, async (url, options) => {
    calls.push(options);
    return replies.shift();
  }, () => { expired = true; panel.clear(); });
  const edit = (name, value) => {
    get(name).value = value;
    get('form').oninput({ target: get(name) });
  };
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const submit = () => { get('form').onsubmit({ preventDefault() {} }); return tick(); };
  assert.equal(calls.length, 0);
  await panel.show();
  get('editor').open = true;
  assert.equal(get('enabled').checked, true);
  edit('burst', '24');
  edit('roomLimit', '23');
  await submit();
  assert.equal(focused, 'roomLimit');
  assert.equal(get('roomLimit')['aria-describedby'], 'protection-roomLimit-example protection-roomLimit-error');
  assert.match(get('roomLimit-error').textContent, /không được thấp hơn/);
  assert.equal(calls.length, 1);
  edit('roomLimit', '120');
  assert.equal(get('roomLimit')['aria-describedby'], 'protection-roomLimit-example');
  edit('provider', 'turnstile');
  edit('siteKey', 'sample-0123'.repeat(2));
  edit('secret', 's'.repeat(32));
  replies.push({ settings, stats: { ...stats, blocked: 42 } });
  get('refresh').onclick(); await tick();
  assert.equal(get('blocked').textContent, '42');
  assert.equal(get('burst').value, '24');
  assert.equal(get('secret').value.length, 32);
  replies.push({ error: 'invalid-protection', field: 'secret' });
  await submit();
  assert.equal(focused, 'secret');
  assert.equal(get('secret')['aria-invalid'], 'true');
  edit('roomLimit', '121');
  assert.equal(get('secret')['aria-invalid'], 'true', 'unrelated changes must not dismiss server field errors');
  edit('secret', 'z'.repeat(32));
  assert.equal(get('secret')['aria-invalid'], 'false');
  replies.push({ error: 'stale-protection' });
  await submit();
  assert.equal(get('save').disabled, true);
  assert.equal(get('reload').hidden, false);
  assert.equal(get('burst').value, '24');
  const next = { ...settings, revision: 'rev2', burst: 21 };
  replies.push({ settings: next, stats });
  get('reload').onclick(); await tick();
  assert.equal(get('secret').value, '');
  assert.equal(get('burst').value, '21');
  assert.equal(get('save').disabled, false);
  edit('burst', '22');
  replies.push({ settings: { ...next, burst: 22, revision: 'rev3' }, stats });
  await submit();
  assert.deepEqual(calls.at(-1), { method: 'PUT', body: { ...protectionBody(next), burst: 22 } });
  assert.match(get('status').textContent, /Đã lưu/);
  edit('provider', 'turnstile');
  edit('siteKey', 'sample-0123'.repeat(2));
  edit('secret', 's'.repeat(32));
  const configured = { ...next, revision: 'rev4', provider: 'turnstile', siteKey: 'sample-0123'.repeat(2), hasSecret: true };
  replies.push({ settings: configured, stats });
  await submit();
  assert.equal(get('secret').value, '');
  assert.equal(get('clearSecret-field').hidden, true);
  edit('provider', 'altcha');
  assert.equal(get('clearSecret-field').hidden, false);
  get('clearSecret').checked = true;
  replies.push({ settings: { ...next, revision: 'rev5', siteKey: 'sample-0123'.repeat(2) }, stats });
  await submit();
  assert.equal(calls.at(-1).body.clearSecret, true);
  assert.equal(calls.at(-1).body.revision, 'rev4');
  assert.ok(!('secret' in calls.at(-1).body));
  assert.equal(get('clearSecret-field').hidden, true);
  edit('provider', 'turnstile');
  edit('secret', 's'.repeat(32));
  replies.push({ error: 'unauthorized' });
  await panel.show();
  assert.ok(expired && root.hidden);
  assert.equal(get('secret').value, '');
  assert.equal(get('blocked').textContent, '');
});
