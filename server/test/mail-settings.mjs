import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openroom-mail-'));
Object.assign(process.env, { DATA_DIR: dir, RESEND_API_KEY: '', MAIL_VAULT_KEY: '', SMTP_HOST: '',
  SMTP_USER: '', SMTP_PASS: '', LOG_OTP: '0', FROM_EMAIL: 'Class <mail@example.test>' });
const { handleApi } = await import('../dist/httpApi.js');
const { store } = await import('../dist/store.js');
const auth = await import('../dist/auth.js');
const owner = 'owner@example.test';
Object.assign(store.data.admin, { configured: true, email: owner, allowedDomains: ['example.test'] });
const admin = auth.issueSession(owner, 'admin');
const host = auth.issueSession('host@example.test', 'host');
const server = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const key = 're_' + randomBytes(24).toString('hex');
const draft = { provider: 'resend', from: process.env.FROM_EMAIL, apiKey: key };
const vault = path.join(dir, 'mail-settings.vault');
const call = (method, data, token = admin, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ hostname: '127.0.0.1', port: server.address().port,
    path: '/api/admin/mail' + (method === 'POST' ? '/test' : ''), method,
    headers: { host: 'room.example.test', origin: 'https://room.example.test', 'content-type': 'application/json',
      'content-length': Buffer.byteLength(JSON.stringify(data) ?? ''), cookie: `__Host-openroom=${token}`, 'x-openroom': '1', ...headers },
  }, res => {
    let text = '';
    res.on('data', c => { text += c; });
    res.on('end', () => {
      assert.ok(!text.includes(key) && !text.includes(admin));
      assert.equal(res.headers['cache-control'], 'no-store');
      resolve({ status: res.statusCode, body: JSON.parse(text || '{}') });
    });
  });
  req.on('error', reject);
  req.end(JSON.stringify(data));
});

test('only the owner may inspect, test or change mail; retain normal CSRF checks', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'unexpected' }));
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    for (const token of [host, '']) assert.equal((await call(method, undefined, token)).status, 401);
    if (method !== 'GET') {
      assert.equal((await call(method, draft, admin, { origin: 'https://foreign.example.test' })).status, 403);
      assert.equal((await call(method, draft, admin, { 'x-openroom': '0' })).status, 403);
    }
  }
  assert.equal((await call('GET')).body.provider, 'none');
  assert.equal((await call('POST', { ...draft, to: 'other@example.test' })).status, 400);
  assert.equal((await call('PUT', { ...draft, from: 'one@example.test, two@example.test' })).status, 400);
  assert.equal(send.mock.callCount(), 0);
});

test('test sends only to current owner; reject failed or malformed acknowledgements without changes', async t => {
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempt === 1) throw new Error(key);
    if (attempt === 2) return new Response(key, { status: 401 });
    if (attempt === 3) return Response.json({ id: null });
    if (attempt === 4) return new Response('not JSON');
    return Response.json({ id: 'accepted' });
  });
  for (let i = 0; i < 4; i++) assert.equal((await call('PUT', draft)).status, 422);
  assert.equal((await call('POST', draft)).status, 200);
  assert.ok(!fs.existsSync(vault));
  assert.equal((await call('GET')).body.provider, 'none');
});

test('serialize changes and recheck session after provider acceptance', async t => {
  const token = auth.issueSession(owner, 'admin');
  let release, started;
  const start = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const timeout = setTimeout(() => { started(); release(); }, 5000);
  t.after(() => clearTimeout(timeout));
  const send = t.mock.method(globalThis, 'fetch', async () => {
    started(); await gate;
    return Response.json({ id: 'accepted' });
  });
  const first = call('PUT', draft, token);
  await start;
  try {
    assert.ok(!fs.existsSync(vault));
    assert.equal((await call('PUT', draft)).status, 409);
    assert.equal((await call('DELETE')).status, 409);
    auth.revokeSession(token);
  } finally { release(); }
  assert.equal((await first).status, 401);
  assert.equal(send.mock.callCount(), 1);
  assert.ok(!fs.existsSync(vault));
});

test('do not overwrite a changed sender or a newly locked vault after a slow test', async t => {
  const { saveMailSettings } = await import('../dist/mailVault.js');
  saveMailSettings({ provider: 'none' });
  const initial = fs.readFileSync(vault);
  const before = store.data.admin.fromEmail;
  const changed = 'changed@example.test';
  t.mock.method(globalThis, 'fetch', async () => {
    if (store.data.admin.fromEmail !== changed) store.data.admin.fromEmail = changed;
    else fs.writeFileSync(vault, 'locked', { mode: 0o600 });
    return Response.json({ id: 'accepted' });
  });
  try {
    assert.equal((await call('PUT', draft)).status, 409);
    assert.ok(initial.equals(fs.readFileSync(vault)));
    assert.equal((await call('PUT', draft)).status, 503);
    assert.ok(fs.readFileSync(vault).equals(Buffer.from('locked')));
  } finally {
    store.data.admin.fromEmail = before;
    fs.rmSync(vault, { force: true });
  }
});

test('bilingual invitations describe a room without assigning a purpose to it', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'accepted' }));
  const { saveMailSettings } = await import('../dist/mailVault.js');
  const name = 'Lớp 10A · Team review';
  const url = 'https://room.example.test/?invite=TEST2345';
  try {
    saveMailSettings(draft);
    assert.ok((await auth.sendInviteEmail(['guest@example.test'], name, 'TEST2345', url)).ok);
    const { subject, html } = JSON.parse(send.mock.calls.at(-1).arguments[1].body);
    assert.ok(subject.includes(name) && html.includes(name));
    assert.ok(html.includes(`href="${url}"`) && html.includes('TEST2345'));
    assert.match(html, /mời bạn vào phòng|mời vào phòng/i);
    assert.match(html, /join a room/i);
    assert.doesNotMatch(html.replaceAll(name, ''), /lớp học|giáo viên|\b(class|teacher|student)\b/iu);
  } finally {
    fs.rmSync(vault, { force: true });
  }
});

test('save verifies first, stores only ciphertext, edits without echoing credentials and rolls back', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'accepted' }));
  assert.equal((await call('PUT', draft)).status, 200);
  const [url, req] = send.mock.calls[0].arguments;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(req.redirect, 'error');
  assert.ok(req.headers.Authorization === `Bearer ${key}` && !req.body.includes(key));
  assert.deepEqual(JSON.parse(req.body).to, [owner]);
  assert.equal(JSON.parse(req.body).from, draft.from);
  assert.equal(fs.statSync(vault).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, 'mail-settings.key')).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(vault).includes(key) && !JSON.stringify(store.data).includes(key));
  const info = (await call('GET')).body;
  assert.equal(info.provider, 'resend');
  assert.ok(!('apiKey' in info));
  assert.equal((await call('POST', {})).status, 200);
  const edit = { provider: 'resend', from: 'other@example.test' };
  const previous = fs.readFileSync(vault);
  const broken = t.mock.method(store, 'commitAdmin', () => { throw new Error(key); });
  assert.equal((await call('PUT', edit)).status, 503);
  broken.mock.restore();
  assert.ok(previous.equals(fs.readFileSync(vault)));
  assert.equal((await call('PUT', edit)).status, 200);
  assert.equal(store.data.admin.fromEmail, edit.from);
  assert.ok((await auth.sendOtpEmail(owner, 'fixture')).ok);
  const delivery = send.mock.calls.at(-1).arguments[1];
  assert.ok(delivery.headers.Authorization === `Bearer ${key}`);
  assert.equal(JSON.parse(delivery.body).from, edit.from);
  assert.equal((await call('DELETE')).status, 409);
  store.data.admin.passwordHash = 'scrypt-v1:' + randomBytes(16).toString('hex') + ':' + randomBytes(32).toString('hex');
  assert.equal((await call('DELETE')).body.provider, 'none');
  assert.ok(!(await auth.sendOtpEmail(owner, 'fixture')).ok);
});

test('browser SMTP rejects unsafe drafts and does not lend saved credentials to another destination', async t => {
  const dns = (await import('node:dns/promises')).default;
  const { saveMailSettings } = await import('../dist/mailVault.js');
  const smtp = { provider: 'smtp', host: 'smtp.example.test', port: 465, from: draft.from,
    user: randomBytes(12).toString('hex'), password: randomBytes(16).toString('hex') };
  const lookup = t.mock.method(dns, 'lookup', async () => [{ address: '127.0.0.1', family: 4 }]);
  for (const invalid of [{ host: '127.0.0.1' }, { host: 'localhost' }, { port: 25 }, { port: '465' },
    { secure: false }, { to: 'other@example.test' }, { password: '' }, { user: '' }, { password: 'x'.repeat(9000) }]) {
    assert.equal((await call('PUT', { ...smtp, ...invalid })).status, 400);
  }
  saveMailSettings(smtp);
  const view = (await call('GET')).body;
  assert.equal(view.host, smtp.host);
  assert.ok(!('user' in view) && !('password' in view));
  const blank = { ...smtp, user: '', password: '' };
  for (const diff of [{ host: 'other.example.test' }, { port: 587 }, { user: 'another' }]) {
    assert.equal((await call('PUT', { ...blank, ...diff })).status, 400);
  }
  assert.equal(lookup.mock.callCount(), 0);
  const before = fs.readFileSync(vault);
  assert.equal((await call('PUT', blank)).status, 422);
  assert.equal(lookup.mock.callCount(), 1);
  assert.ok(before.equals(fs.readFileSync(vault)));
  const { readMailSettings } = await import('../dist/mailVault.js?reload');
  assert.ok(readMailSettings().password === smtp.password);
  before[0] ^= 1;
  fs.writeFileSync(vault, before);
  assert.equal((await call('GET')).body.source, 'locked');
  assert.equal((await call('DELETE')).status, 503);
  assert.equal((await call('PUT', smtp)).status, 503);
  assert.ok(before.equals(fs.readFileSync(vault)));
});
