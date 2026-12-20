import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const dir = mkdtempSync(join(tmpdir(), 'openroom-oidc-'));
process.env.DATA_DIR = dir;
Object.assign(process.env, { LOG_OTP: '1', SMTP_HOST: '', RESEND_API_KEY: '', OTP_RATE_LIMIT_SECONDS: '0' });
after(() => rmSync(dir, { recursive: true, force: true }));
for (const key of Object.keys(process.env)) if (key.startsWith('OIDC_')) delete process.env[key];
const { handleApi } = await import('../dist/httpApi.js');
const { store } = await import('../dist/store.js');
const auth = await import('../dist/auth.js');
const { config } = await import('../dist/config.js');
const issuer = 'https://id.example.test/tenant';
const origin = 'https://room.example.test';
const settings = {
  OIDC_ENABLED: '1', OIDC_ISSUER: issuer, OIDC_ORIGIN: origin,
  OIDC_CLIENT_ID: 'classroom', OIDC_CLIENT_SECRET: randomBytes(24).toString('hex'),
  OIDC_ADMIN_GROUP: 'operators', OIDC_HOST_GROUP: 'teachers',
};
function enable() {
  Object.assign(process.env, settings);
  Object.assign(store.data.admin, { configured: true, email: 'owner@example.test', allowedDomains: ['example.test'] });
}
async function request(url, headers = {}, method = 'GET') {
  const result = { status: 404, headers: {}, body: '' };
  await handleApi({ url, headers, method }, {
    writeHead(status, values) { result.status = status; Object.assign(result.headers, values); },
    setHeader(k, v) { result.headers[k.toLowerCase()] = v; },
    end(body) { result.body = body ?? ''; },
  }, {});
  return result;
}
const status = async () => JSON.parse((await request('/api/admin/status')).body).oidc;

test('organization login requires explicit, complete HTTPS configuration and prior setup', async () => {
  assert.equal(await status(), false);
  Object.assign(process.env, settings);
  assert.equal(await status(), false);
  enable();
  assert.equal(await status(), true);
  for (const [key, value] of Object.entries({ OIDC_ENABLED: '0', OIDC_ISSUER: 'http://id.example.test',
    OIDC_ORIGIN: origin + '/evil', OIDC_CLIENT_SECRET: '', OIDC_ADMIN_GROUP: 'teachers' })) {
    process.env[key] = value;
    assert.equal(await status(), false);
    assert.equal((await request('/api/auth/oidc/start')).status, 404);
    enable();
  }
});

const callback = '/api/auth/oidc/callback';
const start = '/api/auth/oidc/start';
const metadata = {
  issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
  jwks_uri: issuer + '/keys', code_challenge_methods_supported: ['S256'],
};
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
let provider = () => { throw new Error('unexpected network'); };
globalThis.fetch = async (url, opts) => {
  assert.equal(opts.redirect, 'manual');
  if (String(url) === issuer + '/.well-known/openid-configuration') return Response.json(metadata);
  return provider(String(url), opts);
};
async function begin(prior = '') {
  enable();
  const res = await request(start, { host: 'untrusted.example.test', cookie: prior });
  assert.equal(res.status, 303);
  const url = new URL(res.headers.location);
  assert.equal(url.origin + url.pathname, metadata.authorization_endpoint);
  const params = Object.fromEntries(url.searchParams);
  const cookie = res.headers['set-cookie'];
  assert.ok(cookie.startsWith('__Host-') && ['SameSite=Lax', 'Secure', 'HttpOnly', 'Path=/'].every(v => cookie.includes(v)));
  assert.ok(!cookie.includes(params.state));
  return { params, cookie: cookie.split(';')[0] };
}
test('start pins callback, requests code with fresh PKCE, nonce and browser-bound state', async () => {
  const { params } = await begin();
  assert.equal(params.redirect_uri, origin + callback);
  assert.equal(params.response_type, 'code');
  assert.equal(params.code_challenge_method, 'S256');
  assert.ok(!params.client_secret && !params.code_verifier);
  const next = await begin();
  for (const k of ['state', 'nonce', 'code_challenge']) {
    assert.ok(params[k].length >= 32 && params[k] !== next.params[k]);
  }
});
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test', use: 'sig', alg: 'RS256' };
const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
let exchanges = 0;
async function finish(flow, changes = {}, query = '', badSignature = false) {
  const { params, cookie } = flow;
  provider = (url, opts) => {
    if (url === metadata.jwks_uri) return Response.json({ keys: [jwk] });
    assert.equal(url, metadata.token_endpoint);
    exchanges++;
    const form = new URLSearchParams(opts.body);
    assert.equal(form.get('redirect_uri'), origin + callback);
    assert.equal(form.get('code'), 'fixture');
    assert.ok(createHash('sha256').update(form.get('code_verifier')).digest('base64url') === params.code_challenge);
    assert.ok(new Headers(opts.headers).get('authorization')?.startsWith('Basic '));
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, sub: 'user', aud: settings.OIDC_CLIENT_ID, nonce: params.nonce,
      exp: now + 300, iat: now, email_verified: true, email: 'Teacher@Example.test', groups: ['teachers'], ...changes };
    const data = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
    const sig = sign('sha256', Buffer.from(data), privateKey);
    if (badSignature) sig[0] ^= 1;
    return Response.json({ token_type: 'Bearer', access_token: randomBytes(16).toString('hex'),
      id_token: data + '.' + sig.toString('base64url') });
  };
  return request(`${callback}?code=fixture&state=${params.state}${query}`, { cookie });
}
function sessionCookie(res) {
  const cookie = res.headers['set-cookie'].find(v => v.startsWith('__Host-openroom='));
  assert.ok(cookie && ['HttpOnly','Secure','SameSite=Strict','Path=/'].every(v => cookie.includes(v)));
  assert.ok(cookie.split('; ').includes(`Max-Age=${Math.min(config.sessionTtlMs / 1000, 3600)}`));
  return cookie.split(';')[0];
}
const browserHeaders = cookie => ({ cookie, origin, host: new URL(origin).host, 'sec-fetch-site': 'same-origin', 'x-openroom': '1' });

test('exchange validates PKCE and issues an HttpOnly host session usable on the REST API', async () => {
  const res = await finish(await begin(), {}, '&next=https://other.example.test');
  assert.equal(res.status, 303);
  assert.equal(res.headers.location, '/home');
  assert.equal(res.headers['referrer-policy'], 'no-referrer');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.body, '');
  const headers = browserHeaders(sessionCookie(res));
  assert.deepEqual(JSON.parse((await request('/api/auth/me', headers)).body), { email: 'teacher@example.test', role: 'host' });
  assert.equal((await request('/api/admin/config', headers)).status, 401);
  const token = headers.cookie.split('=')[1];
  assert.equal(auth.validateSession(token)?.email, 'teacher@example.test');
  assert.ok(!JSON.stringify(store.data).includes(token));
});
test('only the configured admin with explicit admin group receives admin privileges', async () => {
  const res = await finish(await begin(), { email: 'owner@example.test', groups: ['operators'] });
  assert.equal(res.headers.location, '/admin');
  const headers = browserHeaders(sessionCookie(res));
  assert.equal((await request('/api/admin/config', headers)).status, 200);
});
function denied(res) {
  assert.equal(res.headers.location, '/?tab=host&oidc=failed');
  assert.ok(!res.headers['set-cookie']);
  assert.equal(res.body, '');
}
test('accepts only the exact client ID as a singleton audience array', async () => {
  const id = settings.OIDC_CLIENT_ID;
  const res = await finish(await begin(), { aud: [id] });
  assert.equal(res.headers.location, '/home');
  sessionCookie(res);
  for (const aud of [[], ['other'], [[id]], [id, id], [id, 'other']]) {
    denied(await finish(await begin(), { aud, azp: id }));
  }
  denied(await finish(await begin(), { aud: [id], azp: 'other' }));
});
test('rejects invalid signatures, claims and unauthorized email/group combinations', async () => {
  denied(await finish(await begin(), {}, '', true));
  for (const changes of [
    { iss: origin }, { aud: 'other' }, { aud: [settings.OIDC_CLIENT_ID, 'other'] }, { azp: 'other' },
    { exp: 1 }, { exp: undefined }, { nonce: 'other' }, { iat: 9e9 }, { nbf: 9e9 }, { sub: '' },
    { email_verified: false }, { email_verified: 'true' }, { email: 'x@example.test@evil.test' },
    { email: 'teacher@outside.test' }, { email: 'owner@example.test' }, { groups: 'teachers' },
    { groups: [] }, { groups: ['operators'] }, { groups: ['Teachers'] }, { groups: ['teachers', 1] },
  ]) denied(await finish(await begin(), changes));
});

test('state requires the initiating browser, expires, and cannot be replayed even concurrently', async () => {
  const flow = await begin();
  const before = exchanges;
  denied(await finish({ ...flow, cookie: (await begin()).cookie }));
  denied(await finish({ ...flow, cookie: '' }));
  for (const query of ['&state=other', '&code=extra', '&error=denied', '&iss=https://other.test', '&id_token=bad'])
    denied(await finish(await begin(), {}, query));
  const expired = await begin();
  const now = Date.now;
  try { Date.now = () => now() + 301_000; denied(await finish(expired)); } finally { Date.now = now; }
  assert.equal(exchanges, before);
  const [ok, replay] = await Promise.all([finish(flow), finish(flow)]);
  assert.equal(ok.headers.location, '/home');
  denied(replay);
  assert.equal(exchanges, before + 1);
});

test('cookie requires same-origin browser request, is revoked on logout', async () => {
  const headers = browserHeaders(sessionCookie(await finish(await begin())));
  for (const overrides of [{origin: issuer}, {'sec-fetch-site':'same-site'}]) {
    assert.equal((await request('/api/auth/me', {...headers, ...overrides})).status, 401);
  }
  for (const overrides of [{origin: issuer}, {'x-openroom': undefined}]) {
    assert.equal((await request('/api/auth/logout', {...headers, ...overrides}, 'POST')).status, 403);
  }
  assert.equal((await request('/api/auth/me', headers)).status, 200);
  assert.equal((await request('/api/auth/logout', headers, 'POST')).status, 200);
  assert.equal((await request('/api/auth/me', headers)).status, 401);
});
test('host signaling resolves cookie only on the configured origin and rechecks revocation', async () => {
  const { createServer } = await import('node:http');
  const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
  const { EventEmitter } = await import('node:events');
  const io = createSignalingServer(createServer(), {});
  const headers = browserHeaders(sessionCookie(await finish(await begin())));
  const socket = new EventEmitter();
  const handshake = h => new Promise(resolve => io.engine.middlewares[0]({ method: 'GET', headers: h }, {}, resolve));
  assert.ok(await handshake({ ...headers, origin: issuer }));
  assert.equal(await handshake(headers), undefined);
  socket.request = { headers, socket: { remoteAddress: '127.0.0.1' } };
  socket.use = () => {};
  io.of('/').listeners('connection')[0](socket);
  const joinHost = () => new Promise(resolve => socket.emit('join', { role: 'host', displayName: 'Teacher', roomId: 'fixture' }, resolve));
  try {
    store.data.rooms.fixture = { roomId: 'fixture', hostEmail: 'other@example.test' };
    assert.equal((await joinHost()).error, 'forbidden');
    Object.assign(store.data.rooms.fixture, { hostEmail: 'teacher@example.test', e2ee: 'a'.repeat(64) });
    assert.equal((await joinHost()).error, 'e2ee-required');
    delete store.data.rooms.fixture;
    assert.equal((await joinHost()).error, 'room-not-found');
    await request('/api/auth/logout', headers, 'POST');
    assert.equal((await joinHost()).error, 'unauthorized');
  } finally { await io.close(); }
});
async function otpLogin(email, headers) {
  const { Readable } = await import('node:stream');
  const { debugCode: code } = await auth.requestOtp(email);
  assert.ok(code);
  const req = Object.assign(Readable.from([JSON.stringify({email, code})]), { method:'POST', url:'/api/auth/verify-otp', headers });
  let result, cookie;
  await handleApi(req, {
    setHeader(k, v) { if (k.toLowerCase() === 'set-cookie') cookie = v; },
    writeHead(status) { assert.equal(status, 200); }, end(data) { result = JSON.parse(data); },
  }, {});
  assert.ok(result.ok && !('token' in result));
  assert.ok(cookie.startsWith('__Host-openroom='));
  return browserHeaders(cookie.split(';')[0]);
}
test('successful OTP login replaces a browser session without changing the OTP API', async () => {
  const headers = browserHeaders(sessionCookie(await finish(await begin())));
  const otp = await otpLogin('owner@example.test', headers);
  assert.equal((await request('/api/auth/me', headers)).status, 401);
  assert.equal(JSON.parse((await request('/api/auth/me', otp)).body).role, 'admin');
  // A cross-site callback carries the Lax flow cookie, not the Strict session cookie.
  const next = browserHeaders(sessionCookie(await finish(await begin(otp.cookie))));
  assert.equal((await request('/api/auth/me', otp)).status, 401);
  assert.equal((await request('/api/auth/me', next)).status, 200);
});
test('logout-all revokes OTP and OIDC sessions together and notifies both watchers', async () => {
  const otp = await otpLogin('teacher@example.test', browserHeaders(''));
  const oidc = browserHeaders(sessionCookie(await finish(await begin())));
  const ended = [];
  const stop = [otp, oidc].map(({cookie}, i) => auth.watchSession(auth.validateSession(cookie.split('=')[1]), () => ended.push(i)));
  try {
    assert.equal((await request('/api/auth/logout-all', oidc, 'POST')).status, 200);
    assert.deepEqual(ended.sort(), [0, 1]);
    for (const h of [otp, oidc]) assert.equal((await request('/api/auth/me', h)).status, 401);
  } finally { stop.forEach(fn => fn()); }
});
test('an operator lifetime below one hour limits both OIDC cookie and session', async () => {
  const original = config.sessionTtlMs;
  try {
    config.sessionTtlMs = 60000;
    const before = Date.now();
    const token = sessionCookie(await finish(await begin())).split('=')[1];
    const expires = auth.validateSession(token).expiresAt;
    assert.ok(expires >= before + 60000 && expires <= Date.now() + 60000);
  } finally { config.sessionTtlMs = original; }
});
test('provider failures do not leak details and discovery must match the configured issuer', async () => {
  const original = metadata.issuer;
  try {
    metadata.issuer = 'https://other.example.test';
    denied(await request(start));
  } finally { metadata.issuer = original; }
  const {params, cookie} = await begin();
  provider = () => { throw new Error('provider failure'); };
  denied(await request(`${callback}?code=fixture&state=${params.state}`, {cookie}));
});

test('browser session expires and cookie cannot be used as an OTP bearer', async () => {
  const headers = browserHeaders(sessionCookie(await finish(await begin())));
  const token = headers.cookie.split('=')[1];
  assert.equal((await request('/api/auth/me', {authorization: 'Bearer ' + token})).status, 401);
  const now = Date.now;
  try {
    Date.now = () => now() + 3600_001;
    assert.equal((await request('/api/auth/me', headers)).status, 401);
  } finally { Date.now = now; }
});

test('even rejected callback requests cannot be written to the bundled proxy access log', async () => {
  const {readFileSync} = await import('node:fs');
  const nginx = readFileSync(new URL('../../client/nginx.conf', import.meta.url), 'utf8');
  assert.ok(/location [^\n]*\/api\/auth\/oidc\/[^}]*access_log off;/.test(nginx));
});
test('a removed host domain invalidates an organization session', async () => {
  const headers = browserHeaders(sessionCookie(await finish(await begin())));
  store.data.admin.allowedDomains = ['another.example.test'];
  try { assert.equal((await request('/api/auth/me', headers)).status, 401); }
  finally { enable(); }
});
