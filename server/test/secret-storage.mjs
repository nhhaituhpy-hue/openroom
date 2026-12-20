import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test, after } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openroom-auth-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = path.join(dir, 'openroom.json');
const email = 'admin@example.test';
Object.assign(process.env, {
  DATA_DIR: dir, RECORDINGS_DIR: path.join(dir, 'recordings'), LOG_OTP: '1', DEBUG: '',
  SMTP_HOST: '', RESEND_API_KEY: '', DRIVE_SERVICE_ACCOUNT: '', DRIVE_CLIENT_SECRET: '',
  DRIVE_CLIENT_ID: '', DRIVE_VAULT_KEY: '', OTP_RATE_LIMIT_SECONDS: '30', OTP_MAX_ATTEMPTS: '5',
  SESSION_TTL_HOURS: '12', OTP_TTL_MINUTES: '5',
});
const { store } = await import('../dist/store.js');
const auth = await import('../dist/auth.js');
const { config } = await import('../dist/config.js');
const { handleApi } = await import('../dist/httpApi.js');
Object.assign(store.data.admin, { configured: true, email, allowedDomains: ['example.test'] });

test('demo OTP and session survive a save only in memory; logout revokes', async t => {
  const logs = [];
  for (const name of ['log', 'warn', 'error']) t.mock.method(console, name, (...args) => logs.push(args.join(' ')));
  const { debugCode } = await auth.requestOtp(email);
  assert.ok(/^\d{6}$/.test(debugCode));
  assert.equal((await auth.requestOtp(email)).error, 'rate-limited');
  store.save();
  assert.ok(!('otp' in JSON.parse(fs.readFileSync(file))));
  const { token } = auth.verifyOtp(email, debugCode);
  assert.equal(auth.validateSession(token)?.role, 'admin');
  assert.equal(auth.verifyOtp(email, debugCode).ok, false);
  store.save();
  assert.ok(!('sessions' in JSON.parse(fs.readFileSync(file))));
  assert.ok(!logs.some(line => line.includes(debugCode) || line.includes(token)));
  assert.ok(!auth.validateSession('constructor'));
  auth.revokeSession(token);
  assert.ok(!auth.validateSession(token));
});

test('issued sessions use the configured or explicit lifetime without writing credentials', t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const save = t.mock.method(store, 'save', () => { throw new Error('no disk'); });
  assert.equal(typeof auth.issueSession, 'function');
  const first = auth.issueSession(email, 'admin');
  const short = auth.issueSession('host@example.test', 'host', 1500);
  assert.ok(/^[a-f0-9]{64}$/.test(first) && first !== short);
  assert.equal(auth.validateSession(first)?.expiresAt, now + config.sessionTtlMs);
  assert.equal(auth.validateSession(short)?.role, 'host');
  now += 1500;
  assert.ok(!auth.validateSession(short));
  assert.ok(auth.validateSession(first));
  auth.revokeSession(first);
  assert.equal(save.mock.callCount(), 0);
});

test('account logout invalidates all matching sessions before notifying live watchers', t => {
  const first = auth.issueSession(email, 'admin');
  const second = auth.issueSession(email, 'admin');
  const other = auth.issueSession('other@example.test', 'host');
  const closed = [];
  const unwatch = [first, second, other].map((token, i) => auth.watchSession(auth.validateSession(token), () => {
    assert.ok(!auth.validateSession(first) && !auth.validateSession(second));
    closed.push(i);
  }));
  t.mock.method(store, 'save', () => { throw new Error('no disk'); });
  try {
    auth.revokeSession(first, true);
    assert.deepEqual(closed, [0, 1]);
    assert.ok(auth.validateSession(other));
  } finally {
    unwatch.forEach(stop => stop());
    auth.revokeSession(other);
  }
});

test('failed delivery never activates an OTP or reflects provider diagnostics', async t => {
  t.mock.method(console, 'warn', () => {});
  const address = 'fail@example.test';
  config.logOtp = false;
  config.resendApiKey = crypto.randomUUID();
  let code;
  t.mock.method(globalThis, 'fetch', async (_, req) => {
    code = JSON.parse(req.body).html.match(/>(\d{6})</)[1];
    return new Response(code, { status: 403 });
  });
  try {
    const result = await auth.requestOtp(address);
    assert.ok(code && !result.ok && !result.debugCode);
    assert.ok(!auth.verifyOtp(address, code).ok);
    const sent = await auth.sendOtpEmail(address, code);
    assert.ok(!sent.error.includes(code));
  } finally {
    config.logOtp = true;
    config.resendApiKey = '';
  }
});

test('startup scrubs legacy credentials, preserves classroom data and hardens permissions', async () => {
  const secret = crypto.randomUUID();
  const legacy = {
    admin: { configured: true, email, allowedDomains: ['example.test'], fromEmail: email, setupAt: 1,
      ['resendApiKey']: secret, driveServiceAccount: secret, driveRefreshToken: secret,
      driveClientId: secret, driveClientSecret: secret, driveFolderId: 'folder' },
    sessions: { [secret]: { email, role: 'admin', expiresAt: Date.now() + 10000 } },
    otp: { [email]: { code: secret } }, rooms: { abc: { roomId: 'room' } },
    meetings: { room: { clock: { elapsed: 8 }, events: [] } }, recordings: { rec: { size: 1 } },
  };
  fs.writeFileSync(file, JSON.stringify(legacy));
  fs.chmodSync(file, 0o644);
  const { store: migrated } = await import('../dist/store.js?upgrade');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const { store: restarted } = await import('../dist/store.js?restart');
  assert.deepEqual(restarted.data, migrated.data);
  for (const key of ['rooms', 'meetings', 'recordings']) assert.deepEqual(restarted.data[key], legacy[key]);
  assert.deepEqual(restarted.data.admin, { configured: true, email, allowedDomains: ['example.test'],
    fromEmail: email, setupAt: 1, driveFolderId: 'folder' });
});

test('save avoids stale temp files and retains prior state on rename failure', t => {
  const stale = file + '.tmp';
  fs.writeFileSync(stale, 'stale', { mode: 0o644 });
  fs.chmodSync(stale, 0o644);
  store.save();
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const before = fs.readFileSync(file);
  const files = fs.readdirSync(dir);
  t.mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  assert.throws(() => store.save(), /rename failed/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.deepEqual(fs.readdirSync(dir), files);
  fs.unlinkSync(stale);
});

test('corrupt store neither reopens setup nor leaks JSON fragments', async () => {
  const secret = crypto.randomUUID();
  for (const [i, raw] of ['{}', '{"admin":null}', 'bad-' + secret].entries()) {
    fs.writeFileSync(file, raw);
    await assert.rejects(import(`../dist/store.js?invalid=${i}`), err => !err.message.includes(secret));
    assert.ok(fs.readFileSync(file, 'utf8') === raw);
  }
  store.save();
});

async function api(method, url, body, token) {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  const headers = { host: 'localhost', origin: 'http://localhost', 'x-openroom': '1' };
  if (token) headers.cookie = `__Host-openroom=${token}`;
  Object.assign(req, { method, url: '/api/' + url, headers });
  const result = { headers: {} };
  await handleApi(req, {
    setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
    writeHead(status, headers) { result.status = status; Object.assign(result.headers, headers); },
    end(data) { if (data) result.body = JSON.parse(data); },
  }, {});
  return result;
}
async function login() {
  config.otpRateLimitMs = 0;
  const otp = await api('POST', 'auth/request-otp', { email });
  const verified = await api('POST', 'auth/verify-otp', { email, code: otp.body.debugCode });
  assert.equal(verified.status, 200);
  assert.ok(!('token' in verified.body));
  const cookie = verified.headers['set-cookie'];
  assert.ok(cookie?.startsWith('__Host-openroom=') && cookie.includes('HttpOnly'));
  return cookie.split(';')[0].split('=')[1];
}

test('admin routes reject credentials before mutation and show only provider status', async () => {
  store.data.admin.configured = false;
  const setup = { name: 'Workshop', password: crypto.randomBytes(24).toString('hex'), adminEmail: email, allowedDomains: ['example.test'] };
  const secret = crypto.randomUUID();
  const keys = ['resendApiKey', 'driveClientSecret', 'driveRefreshToken', 'driveServiceAccount', 'driveClientId', 'smtpPass'];
  for (const key of keys) assert.equal((await api('POST', 'admin/setup', { ...setup, [key]: secret })).status, 400);
  assert.equal((await api('POST', 'admin/setup', setup)).status, 200);
  const token = await login();
  for (const key of keys) {
    const r = await api('PUT', 'admin/config', { [key]: secret, allowedDomains: ['*'] }, token);
    assert.equal(r.status, 400);
    assert.ok(!JSON.stringify(r).includes(secret));
  }
  assert.deepEqual(store.data.admin.allowedDomains, setup.allowedDomains);
  config.smtpHost = 'smtp.example.test';
  config.resendApiKey = secret;
  try {
    for (const route of ['admin/status', 'admin/config']) {
      const r = await api('GET', route, null, token);
      assert.equal(r.body.emailProvider, 'smtp');
      assert.ok(!JSON.stringify(r).includes(secret));
    }
    assert.ok(!fs.readFileSync(file, 'utf8').includes(secret));
  } finally {
    config.smtpHost = config.resendApiKey = '';
  }
  await api('POST', 'auth/logout', {}, token);
  assert.equal((await api('GET', 'auth/me', null, token)).status, 401);
});

test('Drive OAuth requires server settings, encrypts refresh across restart and disconnects', async t => {
  store.save();
  const token = await login();
  const route = 'admin/drive/oauth-url?redirectUri=http://localhost/api/drive/oauth-callback';
  assert.equal((await api('GET', route, null, token)).status, 400);
  const secret = crypto.randomUUID();
  const refresh = crypto.randomUUID();
  const key = crypto.randomBytes(32).toString('hex');
  Object.assign(config, { driveClientId: 'demo', driveClientSecret: secret, driveVaultKey: key });
  const start = await api('GET', route, null, token);
  assert.equal(start.status, 200);
  const state = new URL(start.body.url).searchParams.get('state');
  const callback = 'drive/oauth-callback?code=fixture&state=' + state;
  t.mock.method(globalThis, 'fetch', async (url, req) => {
    if (!req.body || req.body.get('client_secret') !== secret) throw new Error('bad request');
    return Response.json({ refresh_token: refresh });
  });
  const before = (await api('GET', 'admin/config', null, token)).body.driveRevision;
  assert.equal((await api('GET', callback)).headers.location, '/admin?drive=ok');
  assert.equal((await api('GET', callback)).headers.location, '/admin?drive=error');
  const vault = path.join(dir, 'drive.vault');
  assert.equal(fs.statSync(vault).mode & 0o777, 0o600);
  const saved = fs.readFileSync(vault);
  const status = await api('GET', 'admin/config', null, token);
  assert.equal(status.body.driveMode, 'oauth');
  assert.notEqual(status.body.driveRevision, before);
  for (const value of [secret, key, refresh]) {
    assert.ok(!saved.includes(value) && !fs.readFileSync(file).includes(value) && !JSON.stringify(status).includes(value));
  }
  const { readRefreshToken } = await import('../dist/driveVault.js?restart');
  assert.ok(readRefreshToken() === refresh);
  saved[0] ^= 1;
  fs.writeFileSync(vault, saved);
  assert.throws(() => readRefreshToken());
  const locked = (await api('GET', 'admin/config', null, token)).body;
  assert.equal(locked.driveMode, 'locked');
  assert.equal(locked.driveSource, 'environment');
  assert.equal((await api('DELETE', 'admin/drive/oauth', { driveRevision: locked.driveRevision, confirmLegacy: true }, token)).status, 200);
  assert.ok(!fs.existsSync(vault));
  assert.equal((await api('GET', 'admin/config', null, token)).body.driveMode, 'none');
});

test('provider failures cannot return token payloads; both Drive export modes work offline', async t => {
  const drive = await import('../dist/drive.js');
  const marker = crypto.randomUUID();
  const access = crypto.randomUUID();
  let uploads = 0;
  let fail = true;
  t.mock.method(globalThis, 'fetch', async (url, req) => {
    if (fail) return Response.json({ error: marker, refresh_token: marker }, { status: 400 });
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: access });
    if (req.headers.authorization !== `Bearer ${access}`) throw new Error('missing access');
    uploads++;
    return Response.json({ id: 'exported' });
  });
  const refused = await drive.exchangeCodeForToken('fixture', 'id', marker, 'https://example.test');
  assert.ok(!refused.ok && !JSON.stringify(refused).includes(marker));
  fail = false;
  const sample = path.join(dir, 'sample.webm');
  fs.writeFileSync(sample, 'fixture');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = JSON.stringify({ client_email: email, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  assert.equal((await drive.uploadToDrive(sample, 'part', 'folder', account)).fileId, 'exported');
  assert.equal((await drive.uploadWithRefreshToken(sample, 'part', marker, 'id', marker)).fileId, 'exported');
  assert.equal(uploads, 2);
});

test('expiry, attempts and restart fail closed; a digest cannot be used as a cookie', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  config.otpRateLimitMs = 0;
  const address = 'host@example.test';
  const { debugCode } = await auth.requestOtp(address);
  for (let n = 0; n < config.otpMaxAttempts; n++) assert.ok(!auth.verifyOtp(address, 'wrong').ok);
  assert.equal(auth.verifyOtp(address, debugCode).error, 'too-many-attempts');
  const expired = await auth.requestOtp(address);
  now += config.otpTtlMs;
  assert.equal(auth.verifyOtp(address, expired.debugCode).error, 'expired');
  const token = await login();
  const digest = crypto.createHash('sha256').update(token).digest('hex');
  assert.ok(!auth.validateSession(digest));
  const pending = await auth.requestOtp(address);
  const restarted = await import('../dist/auth.js?restart');
  assert.ok(!restarted.validateSession(token));
  assert.ok(!restarted.verifyOtp(address, pending.debugCode).ok);
  now += config.sessionTtlMs;
  auth.pruneAuth();
  assert.ok(!auth.validateSession(token));
});

test('a failed config commit cannot activate an unpersisted mail or Drive setting', async t => {
  const token = await login();
  const before = structuredClone(store.data.admin);
  t.mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  const { driveRevision } = (await api('GET', 'admin/config', null, token)).body;
  await assert.rejects(api('PUT', 'admin/config', { driveFolderId: 'changed', driveRevision, allowedDomains: ['*'] }, token));
  assert.equal((await api('GET', 'admin/config', null, token)).body.driveRevision, driveRevision);
  assert.deepEqual(store.data.admin, before);
});

test('DEBUG alone never enables OTP disclosure', async () => {
  process.env.DEBUG = '1';
  delete process.env.LOG_OTP;
  const { config: production } = await import('../dist/config.js?production');
  assert.equal(production.logOtp, false);
});

test('a connected host can check revocation without keeping its raw cookie', async () => {
  const token = await login();
  const session = auth.validateSession(token);
  assert.ok(session && !JSON.stringify(session).includes(token));
  assert.ok(session.active());
  auth.revokeSession(token);
  assert.ok(!session.active());
});

test('Drive callback cannot connect after the initiating session is revoked', async t => {
  const token = await login();
  Object.assign(config, { driveClientId: 'demo', driveClientSecret: crypto.randomUUID(),
    driveVaultKey: crypto.randomBytes(32).toString('hex') });
  const start = await api('GET', 'admin/drive/oauth-url?redirectUri=http://localhost/api/drive/oauth-callback', null, token);
  const state = new URL(start.body.url).searchParams.get('state');
  await api('POST', 'auth/logout', {}, token);
  const exchange = t.mock.method(globalThis, 'fetch', async () => Response.json({ refresh_token: crypto.randomUUID() }));
  const result = await api('GET', 'drive/oauth-callback?code=fixture&state=' + state);
  assert.equal(result.headers.location, '/admin?drive=error');
  assert.equal(exchange.mock.callCount(), 0);
});

test('SMTP takes precedence over Resend without forwarding provider replies', async t => {
  const net = (await import('node:net')).default;
  const marker = crypto.randomUUID();
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fallback'); });
  const { EventEmitter } = await import('node:events');
  const socket = Object.assign(new EventEmitter(), { setTimeout() {}, destroy() {} });
  t.mock.method(net, 'connect', (_, connected) => {
    setImmediate(() => {
      connected();
      setImmediate(() => socket.emit('data', Buffer.from(`500 ${marker}\r\n`)));
    });
    return socket;
  });
  Object.assign(config, { smtpHost: 'smtp.example.test', smtpSecure: false });
  config.resendApiKey = marker;
  try {
    const result = await auth.sendEmail([email], 'test', 'fixture');
    assert.ok(!result.ok && !JSON.stringify(result).includes(marker));
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    config.smtpHost = config.resendApiKey = '';
  }
});
