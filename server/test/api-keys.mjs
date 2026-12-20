import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { mock, test, after } from 'node:test';

const dir = process.env.DATA_DIR = fs.mkdtempSync(join(tmpdir(), 'or-keys-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { issueSession, revokeSession } = await import('../dist/auth.js');
const api = await import('../dist/apiKeys.js');
const email = 'admin@example.test';
store.commitAdmin({ ...store.data.admin, configured: true, email, allowedDomains: ['example.test'], setupAt: Date.now() });
const admin = issueSession(email, 'admin');
const file = join(dir, 'api-keys.json');
const disk = () => fs.readFileSync(file, 'utf8');
const fields = ['createdAt', 'expiresAt', 'id', 'lastUsedAt', 'name', 'revokedAt', 'scopes'];
const input = { name: '  reports  ', scopes: ['rooms:read'], expiresAt: Date.now() + 3600_000 };

async function request(method, path = '', body, token = admin, headers = {}) {
  const req = body instanceof Readable ? body : Readable.from(body === undefined ? [] : [JSON.stringify(body)]);
  req.method = method;
  req.url = '/api/admin/keys' + path;
  req.headers = { cookie: `__Host-openroom=${token}`, ...headers };
  const res = {
    setHeader(name, value) { if (name.toLowerCase() === 'cache-control') this.cache = value; },
    writeHead(status) { this.status = status; },
    end(data) { this.body = JSON.parse(data); },
  };
  await api.handleKeys(req, res);
  assert.equal(res.cache, 'no-store');
  return res;
}

async function create() {
  const res = await request('POST', '', input);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  return res.body;
}

test('only the current cookie admin can issue and list keys; secret returned once', async () => {
  const host = issueSession('host@example.test', 'host');
  assert.equal((await request('GET', '', undefined, host)).status, 401);
  assert.equal((await request('POST', '', input, '', { authorization: `Bearer ${admin}` })).status, 401);
  const transient = issueSession(email, 'admin');
  const stream = new Readable({ read() {} });
  const pending = request('POST', '', stream, transient);
  revokeSession(transient);
  stream.push(JSON.stringify(input));
  stream.push(null);
  assert.equal((await pending).status, 401);
  assert.deepEqual((await request('GET')).body.keys, []);
  const { key, secret } = await create();
  assert.deepEqual(Object.keys(key).sort(), fields);
  assert.equal(key.name, 'reports');
  assert.equal(key.expiresAt, input.expiresAt);
  assert.deepEqual(key.scopes, input.scopes);
  assert.equal(key.revokedAt, null);
  assert.equal(key.lastUsedAt, null);
  assert.ok(Buffer.from(secret, 'base64url').length === 32);
  const digest = createHash('sha256').update(secret).digest('hex');
  assert.ok(disk().includes(digest) && !disk().includes(secret));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const listed = (await request('GET')).body;
  assert.ok(!JSON.stringify(listed).includes(secret) && !JSON.stringify(listed).includes(digest));
  assert.deepEqual(listed.keys, [key]);
  assert.equal(listed.audit[0].keyId, key.id);
  assert.equal(listed.ok, true);
});

test('rejects invalid input without changing the snapshot', async () => {
  const prior = disk();
  for (const [field, error, values] of [
    ['name', 'invalid-name', [null, 123, '', '  ', 'a'.repeat(65), '\tname', 'co\u0085ntrol', 'x\n']],
    ['scopes', 'invalid-scopes', [[], 'rooms:read', ['rooms:read', 'rooms:read'], ['other'], [1]]],
    ['expiresAt', 'invalid-expiry', [null, Date.now(), input.expiresAt + 0.5, String(input.expiresAt), Date.now() + 366 * 86400_000]],
    ['extra', 'invalid-request', [true]],
  ]) {
    for (const value of values) {
      const res = await request('POST', '', { ...input, [field]: value });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, error);
    }
  }
  for (const body of [[], null, Readable.from(['{']), Readable.from([' '.repeat(5000)])]) {
    assert.equal((await request('POST', '', body)).body.error, 'invalid-request');
  }
  assert.equal((await request('POST', '/other', input)).status, 404);
  assert.ok(disk() === prior);
});

test('rotation replaces one key in a single commit; revoke and rotation failures roll back', async () => {
  const { key: old, secret } = await create();
  const path = `/${old.id}`;
  assert.equal((await request('POST', `${path}/rotate`, input)).status, 400);
  const prior = disk();
  const rename = mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  try {
    for (const res of [await request('POST', `${path}/rotate`, {}), await request('DELETE', path), await request('POST', '', input)]) {
      assert.equal(res.body.error, 'storage');
      assert.ok(!('secret' in res.body));
    }
  } finally { rename.mock.restore(); }
  assert.ok(disk() === prior);
  const rotated = (await request('POST', `${path}/rotate`, {})).body;
  assert.ok(rotated.ok && rotated.secret && rotated.secret !== secret);
  assert.notEqual(rotated.key.id, old.id);
  assert.deepEqual(rotated.key.scopes, old.scopes);
  assert.equal(rotated.key.expiresAt, old.expiresAt);
  const { keys } = (await request('GET')).body;
  assert.deepEqual(keys[0], rotated.key);
  assert.ok(keys[1].id === old.id && keys[1].revokedAt >= old.createdAt);
  assert.equal((await request('POST', `${path}/rotate`, {})).status, 404);
  assert.deepEqual((await request('DELETE', `/${rotated.key.id}`)).body, { ok: true });
  assert.ok((await request('GET')).body.keys[0].revokedAt);
});

function bearer(secret) {
  return { headers: { authorization: `Bearer ${secret}` }, rawHeaders: ['Authorization', `Bearer ${secret}`] };
}

test('strict standalone bearer; recheck revocation, rotation and expiry; persist usage', async () => {
  const { secret, key } = await create();
  const req = bearer(secret);
  for (const bad of [
    { headers: { cookie: `__Host-openroom=${admin}` }, url: `/?key=${secret}` },
    { headers: { authorization: `Basic ${secret}` } }, bearer(admin),
    { ...req, rawHeaders: [...req.rawHeaders, 'AUTHORIZATION', req.headers.authorization] },
    { headers: { authorization: [req.headers.authorization] } },
    { ...req, headersDistinct: { authorization: [req.headers.authorization, req.headers.authorization] } },
  ]) assert.ok(api.authenticateAgent(bad) === 401);
  const agent = api.authenticateAgent(req);
  assert.equal(agent.id, key.id);
  assert.deepEqual(Object.keys(agent).sort(), fields);
  assert.ok(agent.lastUsedAt >= key.createdAt);
  assert.equal(JSON.parse(disk()).keys[0].lastUsedAt, agent.lastUsedAt);
  assert.ok(api.agentActive(agent));
  const rotated = (await request('POST', `/${key.id}/rotate`, {})).body;
  assert.equal(api.agentActive(agent), false);
  assert.ok(api.authenticateAgent(req) === 401);
  const next = api.authenticateAgent(bearer(rotated.secret));
  assert.ok(api.agentActive(next));
  const clock = mock.method(Date, 'now', () => key.expiresAt);
  try {
    assert.equal(api.agentActive(next), false);
    assert.ok(api.authenticateAgent(bearer(rotated.secret)) === 401);
    assert.equal((await request('POST', `/${next.id}/rotate`, {})).status, 404);
  } finally { clock.mock.restore(); }
  await request('DELETE', `/${next.id}`);
  assert.equal(api.agentActive(next), false);
  assert.ok(api.authenticateAgent(bearer(rotated.secret)) === 401);
  assert.ok(!disk().includes(secret) && !disk().includes(rotated.secret));
});

test('60 requests per rolling minute per key, independent invalid budget, audited denials', async () => {
  const { key, secret } = await create();
  const other = await create();
  const req = bearer(secret);
  const now = Date.now();
  const clock = mock.method(Date, 'now', () => now);
  try {
    for (let n = 0; n < 60; n++) assert.ok(api.authenticateAgent(req).id === key.id);
    const restarted = await import('../dist/apiKeys.js?restart');
    assert.ok(restarted.authenticateAgent(req) === 429);
    const latest = () => JSON.parse(disk()).audit[0];
    assert.equal(latest().result, 'rate-limited');
    assert.equal(latest().keyId, key.id);
    let invalid;
    for (let n = 0; n < 61; n++) invalid = api.authenticateAgent({ headers: {} });
    assert.ok(invalid === 429);
    assert.equal(latest().result, 'rate-limited');
    assert.equal(latest().keyId, 'unknown');
    assert.ok(api.authenticateAgent(bearer(other.secret)).id === other.key.id);
    clock.mock.mockImplementation(() => now + 60_000);
    assert.ok(api.authenticateAgent(req).id === key.id);
    assert.ok(api.authenticateAgent({ headers: {} }) === 401);
    assert.equal(latest().result, 'unauthorized');
  } finally { clock.mock.restore(); }
});

test('audit retains newest 500 safe events only; persistence failures stop dispatch', async () => {
  const { key, secret } = await create();
  const agent = api.authenticateAgent(bearer(secret));
  const roomId = 'abc123456789def0';
  for (let n = 0; n < 500; n++) api.auditAgent(agent, 'rooms_get', 'ok', roomId);
  api.auditAgent(agent, secret, 'error?args=' + secret, secret);
  const audit = (await request('GET')).body.audit;
  assert.equal(audit.length, 500);
  assert.equal(JSON.parse(disk()).audit.length, 500);
  assert.ok(!disk().includes(secret));
  assert.ok(!('roomId' in audit[0]));
  assert.deepEqual(audit[1], { at: audit[1].at, keyId: key.id, action: 'rooms_get', result: 'ok', roomId });
  const prior = disk();
  const rename = mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  try {
    assert.throws(() => api.auditAgent(agent, 'rooms_get', 'ok'));
    assert.throws(() => api.authenticateAgent(bearer(secret)));
  } finally { rename.mock.restore(); }
  assert.ok(disk() === prior);
});

test('missing, malformed and mismatched private snapshots cannot authorize or be overwritten', async () => {
  const { key, secret } = await create();
  const prior = disk();
  const parsed = JSON.parse(prior);
  const changed = mutate => {
    const copy = structuredClone(parsed);
    mutate(copy);
    return JSON.stringify(copy);
  };
  for (const invalid of [
    changed(data => { data.keys[0].scopes.push('admin'); }),
    changed(data => { data.keys.push(data.keys[0]); }),
    changed(data => { data.keys[0].digest = ''; }),
    changed(data => { data.keys[0].expiresAt = null; }),
    changed(data => { data.audit[0].extra = secret; }),
    changed(data => { data.audit[0].roomId = secret; }),
    changed(data => { data.invalid = [-1]; }),
    `{"partial":"${secret}`, undefined,
  ]) {
    if (invalid === undefined) fs.unlinkSync(file);
    else fs.writeFileSync(file, invalid);
    try {
      assert.equal((await request('GET')).body.error, 'storage');
      assert.equal((await request('POST', '', input)).body.error, 'storage');
      assert.throws(() => api.authenticateAgent(bearer(secret)), e => !e.message.includes(secret));
      assert.throws(() => api.auditAgent(key, 'rooms_get', 'ok'));
      assert.throws(() => api.agentActive(key));
      assert.ok(invalid === undefined ? !fs.existsSync(file) : disk() === invalid);
    } finally { fs.writeFileSync(file, prior, { mode: 0o600 }); }
  }
  const original = { ...store.data.admin };
  for (const change of [{ configured: false }, { email: 'other@example.test' }, { setupAt: original.setupAt + 1 }]) {
    Object.assign(store.data.admin, change);
    try {
      assert.equal(api.agentActive(key), false);
      assert.ok(api.authenticateAgent(bearer(secret)) === 401);
      assert.ok(disk() === prior);
    } finally { Object.assign(store.data.admin, original); }
  }
});

test('active-key cap permits rotation and frees capacity on revoke', async () => {
  const { key } = await create();
  const live = (await request('GET')).body.keys.filter(k => !k.revokedAt && k.expiresAt > Date.now());
  for (let n = live.length; n < 100; n++) await create();
  const over = await request('POST', '', input);
  assert.equal(over.status, 429);
  assert.equal(over.body.error, 'limit');
  const rotated = (await request('POST', `/${key.id}/rotate`, {})).body;
  assert.ok(rotated.ok);
  assert.equal((await request('DELETE', `/${rotated.key.id}`)).status, 200);
  await create();
});
