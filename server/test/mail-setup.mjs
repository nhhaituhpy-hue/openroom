import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openroom-mail-'));
const origin = 'https://class.example.test:9443';
const token = randomBytes(32).toString('hex');
const key = 're_' + randomBytes(24).toString('hex');
const vaultKey = randomBytes(32).toString('hex');
Object.assign(process.env, {
  DATA_DIR: dir, RESEND_API_KEY: '', SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', LOG_OTP: '0',
  MAIL_SETUP_ORIGIN: origin, MAIL_SETUP_TO: 'check@example.test', MAIL_SETUP_TOKEN: token,
  MAIL_VAULT_KEY: vaultKey, FROM_EMAIL: 'Class <mail@example.test>',
});
const { handleApi } = await import('../dist/httpApi.js');
const server = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const form = 'application/x-www-form-urlencoded';
async function post(headers = {}, fields = { token, key }, url = '/api/setup-mail') {
  const body = new URLSearchParams(fields).toString();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: url, method: 'POST',
      headers: { host: new URL(origin).host, 'content-type': form, 'x-openroom': '1', ...headers },
    }, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => {
        assert.ok(!text.includes(key) && !text.includes(token));
        assert.equal(res.headers['cache-control'], 'no-store');
        resolve(res.statusCode);
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('only setup-mail accepts missing Origin and form parameters; explicit foreign origins fail', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response('not accepted', { status: 403 }));
  assert.equal(await post(), 422);
  assert.equal(await post({ origin, 'content-type': form + '; charset=UTF-8' }), 422);
  assert.equal(await post({ 'content-type': form + ';charset=utf-8' }), 422);
  assert.equal(await post({ origin: 'https://another.example.test' }), 403);
  assert.equal(await post({ origin: 'null' }), 403);
  assert.equal(await post({ host: 'other.example.test' }), 403);
  assert.equal(await post({ 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await post({ 'x-openroom': '0' }), 403);
  assert.equal(await post({ 'content-type': form + '-other' }), 415);
  assert.equal(await post({}, { key, token: 'wrong' }), 403);
  assert.equal(await post({}, { key, token, to: 'other@example.test' }), 400);
  assert.equal(await post({}, {}, '/api/admin/setup'), 403);
  assert.equal(send.mock.callCount(), 3);
  assert.equal(fs.existsSync(path.join(dir, 'mail.vault')), false);
});

const { config } = await import('../dist/config.js');
const { store } = await import('../dist/store.js');
const file = path.join(dir, 'mail.vault');

test('disabled by default, with an existing provider, demo or claimed admin', async t => {
  const send = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 500 }));
  const from = config.fromEmail;
  for (const bad of ['one@example.test, two@example.test', 'OpenRoom no-reply@example.com', 'Name <bad@-example.com>']) {
    config.fromEmail = bad;
    try { assert.equal(await post(), 410); } finally { config.fromEmail = from; }
  }
  for (const [name, value] of Object.entries({ smtpHost: 'smtp.example.test', smtpUser: 'set', smtpPass: 'set',
    resendApiKey: 'set', mailSetupTo: '', mailVaultKey: '', mailSetupToken: '', logOtp: true })) {
    const before = config[name];
    config[name] = value;
    try { assert.equal(await post(), 410); } finally { config[name] = before; }
  }
  store.data.admin.configured = true;
  try { assert.equal(await post(), 410); } finally { store.data.admin.configured = false; }
  assert.equal(send.mock.callCount(), 0);
});

test('provider failures and malformed confirmations never publish a key', async t => {
  let attempt = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++attempt === 1) throw new Error(key);
    if (attempt === 2) return new Response(key, { status: 401 });
    if (attempt === 3) return Response.json({ id: null });
    return new Response('not JSON');
  });
  for (let i = 0; i < 4; i++) {
    assert.equal(await post(), 422);
    assert.ok(!fs.existsSync(file));
  }
});

test('recheck admin and vault after the provider responds; existing state wins', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    if (!store.data.admin.configured && !fs.existsSync(file)) store.data.admin.configured = true;
    return Response.json({ id: 'accepted' });
  });
  try { assert.equal(await post(), 410); } finally { store.data.admin.configured = false; }
  assert.ok(!fs.existsSync(file));
  fs.writeFileSync(file, 'unreadable', { mode: 0o600 });
  try {
    assert.equal(await post(), 410);
    assert.equal(fs.readFileSync(file, 'utf8'), 'unreadable');
  } finally { fs.unlinkSync(file); }
});

test('only one submission sends; verify first, encrypt once, reload without bootstrap and never overwrite', async t => {
  let release, started;
  const start = new Promise(resolve => { started = resolve; });
  const timeout = setTimeout(() => { started(); release(); }, 5000);
  t.after(() => clearTimeout(timeout));
  const gate = new Promise(resolve => { release = resolve; });
  const send = t.mock.method(globalThis, 'fetch', async (url, req) => {
    started();
    await gate;
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(req.redirect, 'error');
    const data = JSON.parse(req.body);
    assert.deepEqual(data.to, ['check@example.test']);
    assert.equal(data.from, process.env.FROM_EMAIL);
    assert.ok(req.headers.Authorization === `Bearer ${key}` && !req.body.includes(key));
    return Response.json({ id: 'accepted' });
  });
  const first = post({ origin, 'content-type': form + '; charset=UTF-8' });
  await start;
  assert.ok(!fs.existsSync(file));
  try { assert.equal(await post(), 409); } finally { release(); }
  assert.equal(await first, 200);
  assert.equal(await post(), 410);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(file).includes(key));
  assert.ok(!JSON.stringify(store.data).includes(key));
  const { spawnSync } = await import('node:child_process');
  const check = `import { config } from './dist/config.js';
    import { mailKey } from './dist/mailVault.js';
    if (mailKey() !== process.env.EXPECTED) process.exit(2);`;
  for (const [vault, existing, expected] of [[vaultKey, '', key], ['', '', ''], ['', 'operator', 'operator']]) {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', check], { cwd: new URL('../', import.meta.url),
      env: { ...process.env, MAIL_SETUP_TOKEN: '', MAIL_VAULT_KEY: vault, RESEND_API_KEY: existing, EXPECTED: expected } });
    assert.equal(r.status, 0);
    assert.ok(!r.stdout.includes(key) && !r.stderr.includes(key));
  }
});
