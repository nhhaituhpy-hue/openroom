import { randomBytes } from 'node:crypto';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(join(tmpdir(), 'directory-'));
after(() => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { DATA_DIR: dir, LOG_OTP: '1', SMTP_HOST: '', RESEND_API_KEY: '', OIDC_ENABLED: '0' });
const { handleApi } = await import('../dist/httpApi.js');
const { store } = await import('../dist/store.js');
const auth = await import('../dist/auth.js');
const owner = 'owner@example.test';
let admin;
let offset = 0;
beforeEach(t => {
  const realNow = Date.now;
  offset += 90_000; // isolate per-minute password and OTP budgets
  t.mock.method(Date, 'now', () => realNow() + offset);
  delete store.data.directory;
  store.data.rooms = {};
  store.data.meetings = {};
  store.commitAdmin({ ...store.data.admin, configured: true, email: owner, allowedDomains: ['*'] });
  admin = auth.issueSession(owner, 'admin');
});

async function api(path, data, token, method = data === undefined ? 'GET' : 'POST') {
  const req = Object.assign(Readable.from([JSON.stringify(data ?? {})]), {
    method, url: '/api/' + path,
    headers: { origin: 'http://localhost', host: 'localhost', 'x-openroom': '1',
      cookie: token ? `__Host-openroom=${token}` : '' },
  });
  const result = { status: 404 };
  await handleApi(req, {
    setHeader(key, value) { if (key.toLowerCase() === 'set-cookie') result.cookie = value; },
    writeHead(status) { result.status = status; },
    end(data) { result.body = JSON.parse(data); },
  }, {});
  return result;
}
const route = 'admin/directory';
const listing = async () => (await api(route, undefined, admin)).body;
const write = async data => api(route, { revision: (await listing()).revision, ...data }, admin);
const disk = () => readFileSync(join(dir, 'openroom.json'), 'utf8');

test('only administrators can read a directory; old stores have none by default', async () => {
  assert.equal((await api(route)).status, 401);
  const host = auth.issueSession('guest@example.test', 'host');
  assert.equal((await api(route, undefined, host)).status, 403);
  assert.deepEqual(await listing(), { revision: 0, managed: false, departments: [], accounts: [], audit: [] });
  assert.equal((await api('admin/status')).body.accountLogin, false);
  assert.ok(!Object.hasOwn(JSON.parse(disk()), 'directory'));
});

const addDepartment = async () => {
  assert.equal((await write({ action: 'department', name: '  Bán hàng ' })).status, 200);
  return (await listing()).departments[0];
};

test('department writes require a current admin revision and commit with their audit', async () => {
  const host = auth.issueSession('editor@example.test', 'host');
  const create = { action: 'department', name: 'test', revision: 0 };
  assert.equal((await api(route, create, host)).status, 403);
  const dept = await addDepartment();
  assert.deepEqual(dept, { id: dept.id, name: 'Bán hàng', disabled: false });
  const stale = await api(route, create, admin);
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body, { error: 'stale-directory' });
  for (const name of ['', ' ', 'a'.repeat(81), 7]) {
    assert.equal((await write({ action: 'department', name })).body.error, 'invalid-name');
  }
  assert.equal((await write({ action: 'department', name: 'BÁN HÀNG' })).body.error, 'duplicate-department');
  assert.equal((await write({ action: 'department', id: dept.id, disabled: true, name: 'Support' })).status, 200);
  const current = await listing();
  assert.equal(current.revision, 2);
  assert.deepEqual(current.departments, [{ id: dept.id, disabled: true, name: 'Support' }]);
  assert.equal(current.audit.length, 2);
  assert.equal(current.audit[0].target, dept.id);
  assert.deepEqual(JSON.parse(disk()).directory, current);
});

async function unavailable(task) {
  const save = store.save;
  store.save = () => { throw new Error('private details'); };
  try {
    const response = await task();
    assert.equal(response.status, 503);
    assert.deepEqual(response.body, { error: 'storage' });
  } finally { store.save = save; }
}

test('a failed save cannot publish a phantom revision or leak storage details', async () => {
  const initial = disk();
  await unavailable(() => write({ action: 'department', name: 'Retry' }));
  assert.ok(!Object.hasOwn(store.data, 'directory'));
  store.save();
  assert.ok(disk() === initial);
  await addDepartment();
  assert.equal((await listing()).revision, 1);
});

const email = 'member@example.test';
const account = departmentId => ({ action: 'account', name: 'Member', role: 'manager', email, departmentId });
async function pending() {
  const dept = await addDepartment();
  const response = await write(account(dept.id));
  assert.equal(response.status, 200);
  return { dept, member: (await listing()).accounts[0], token: response.body.activationToken };
}

test('provisioning reserves one address, never adopts a legacy owner and only reveals the token once', async () => {
  const { id } = await addDepartment();
  const data = account(id);
  store.data.rooms.old = { hostEmail: 'Old@example.test' };
  store.data.meetings.closed = { hostEmail: 'prior@example.test' };
  for (const [change, error] of [
    [{ email: owner.toUpperCase() }, 'duplicate-email'], [{ email: 'old@example.test' }, 'legacy-owner'],
    [{ email: 'prior@example.test' }, 'legacy-owner'], [{ email: 'x@.com' }, 'invalid-email'],
    [{ role: 'admin' }, 'invalid-role'], [{ departmentId: 'missing' }, 'invalid-department'],
  ]) assert.equal((await write({ ...data, ...change })).body.error, error);
  const start = Date.now();
  const result = await write({ ...data, email: ` ${email.toUpperCase()} ` });
  assert.equal(result.status, 200);
  const { activationToken, expiresAt } = result.body;
  assert.ok(/^[a-f0-9]{64}$/.test(activationToken));
  assert.ok(expiresAt >= start + 86400000 && expiresAt <= Date.now() + 86400000);
  assert.ok(!disk().includes(activationToken));
  const view = await listing();
  assert.deepEqual(view.accounts, [{ id: view.accounts[0].id, email, name: data.name, role: data.role,
    disabled: false, pending: true, departmentId: id }]);
  assert.ok(!JSON.stringify(view).includes(activationToken));
  assert.equal((await write(data)).body.error, 'duplicate-email');
  const status = (await api('admin/status')).body;
  assert.equal(status.accountLogin, true);
  assert.ok(!JSON.stringify(status).includes(email));
  assert.ok(!['managed', 'directory', 'accounts', 'departments', 'audit'].some(k => k in status));
});

function watched(email) {
  const token = auth.issueSession(email, 'host');
  const session = auth.validateSession(token);
  assert.ok(session);
  let closed = 0;
  const stop = auth.watchSession(session, () => { closed++; stop(); });
  return { token, session, closed: () => closed };
}

test('pending accounts supersede wildcard login, existing sockets and outstanding codes', async () => {
  const session = watched(email);
  const otp = await auth.requestOtp(email);
  assert.ok(otp.ok);
  await pending();
  assert.equal(session.closed(), 1);
  assert.ok(!auth.isEmailAllowed(email));
  assert.ok(!auth.verifyOtp(email, otp.debugCode).ok);
  assert.equal((await auth.requestOtp(email)).error, 'email-not-allowed');
});

const password = randomBytes(24).toString('hex');
const activate = token => api('auth/activate', { token, password });
async function enrolled() {
  const data = await pending();
  const result = await activate(data.token);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: true });
  assert.ok(!result.cookie);
  return data;
}

test('activation expires, requires a strong password, survives failed writes and consumes once without a login', async () => {
  const { token } = await pending();
  assert.equal((await api('auth/activate', { token, password: 'weak' })).body?.error, 'invalid-password');
  offset += 86400000;
  assert.equal((await activate(token)).body.error, 'invalid-activation');
  offset -= 86400000;
  const before = disk();
  await unavailable(() => activate(token));
  assert.ok((await listing()).accounts[0].pending);
  assert.ok(disk() === before);
  const result = await activate(token);
  assert.deepEqual(result.body, { ok: true });
  assert.ok(!result.cookie);
  assert.equal((await activate(token)).body.error, 'invalid-activation');
  const view = await listing();
  assert.equal(view.accounts[0].pending, false);
  assert.equal(view.audit[0].action, 'activate');
  assert.ok(!disk().includes(password) && !JSON.stringify(view).includes('scrypt'));
  assert.ok(auth.isEmailAllowed(email));
  assert.ok((await auth.requestOtp(email)).ok);
});

const login = (value = password) => api('auth/password', { email: email.toUpperCase(), password: value });
const cookieToken = response => response.cookie.split(';')[0].split('=')[1];

test('managers sign in without an allowed domain or admin password and remain ordinary hosts', async () => {
  store.commitAdmin({ ...store.data.admin, allowedDomains: [] });
  const { member, dept } = await enrolled();
  assert.equal((await login(password + 'x')).status, 401);
  const response = await login();
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { ok: true });
  assert.ok(response.cookie.includes('HttpOnly; Secure; SameSite=Strict'));
  const session = cookieToken(response);
  assert.deepEqual((await api('auth/me', undefined, session)).body, { email, role: 'host', account: {
    id: member.id, name: member.name, role: member.role, departmentId: dept.id, departmentName: dept.name,
  } });
  assert.equal((await api(route, undefined, session)).status, 403);
  assert.equal((await api(route, { action: 'policy', managed: false }, session)).status, 403);
  assert.equal((await api('admin/config', undefined, session)).status, 401);
  const { activeAccount } = await import('../dist/departmentAccounts.js');
  assert.deepEqual(activeAccount(email), { id: member.id, name: member.name, role: member.role, departmentId: dept.id, email });
  const restarted = await import('../dist/store.js?restart');
  assert.ok(restarted.store.data.directory.accounts[0].passwordHash === store.data.directory.accounts[0].passwordHash);
});

test('managed policy cuts off legacy sessions and codes permanently, not accounts or the administrator', async () => {
  await enrolled();
  const guest = 'legacy@example.test';
  const legacy = watched(guest), explicit = watched(email);
  const code = await auth.requestOtp(guest);
  assert.ok(code.ok);
  const policy = managed => write({ action: 'policy', managed });
  assert.equal((await policy(true)).status, 200);
  assert.equal(legacy.closed(), 1);
  assert.ok(!auth.isEmailAllowed(guest));
  assert.ok(!(await auth.requestOtp(guest)).ok);
  assert.ok(explicit.session.active() && auth.validateSession(admin));
  assert.equal((await policy(false)).status, 200);
  assert.ok(auth.isEmailAllowed(guest));
  assert.ok(!legacy.session.active() && !auth.verifyOtp(guest, code.debugCode).ok);
  const { updateDirectory } = await import('../dist/departmentAccounts.js');
  const inFlight = auth.requestOtp('flight@example.test');
  updateDirectory({ action: 'policy', managed: true, revision: store.data.directory.revision });
  await policy(false);
  const result = await inFlight;
  assert.ok(!auth.verifyOtp('flight@example.test', result.debugCode).ok);
});

test('role edits invalidate all sessions but never move the account or change its email', async () => {
  const { member } = await enrolled();
  const a = watched(email), b = watched(email);
  const edit = { action: 'account', id: member.id, role: 'host', name: 'Updated' };
  for (const extra of [{ email: 'x@example.test' }, { departmentId: 'other' }, { role: 'admin' }]) {
    assert.equal((await write({ ...edit, ...extra })).status, 400);
  }
  assert.ok(a.session.active());
  assert.equal((await write(edit)).status, 200);
  assert.equal(a.closed() + b.closed(), 2);
  const item = (await listing()).accounts[0];
  assert.deepEqual(item, { ...member, pending: false, name: edit.name, role: edit.role });
});

test('lock, department disable and explicit revocation close sockets and never revive credentials', async () => {
  const { member, dept } = await enrolled();
  const { activeAccount } = await import('../dist/departmentAccounts.js');
  for (const action of ['lock', 'department', 'revoke']) {
    const original = watched(email);
    const code = await auth.requestOtp(email);
    assert.ok(code.ok);
    const change = { action, ...(action === 'department' ? dept : { id: member.id }),
      ...(action !== 'revoke' && { disabled: true }) };
    await unavailable(() => write(change));
    assert.ok(original.session.active());
    assert.equal((await write(change)).status, 200);
    assert.equal(original.closed(), 1);
    if (action !== 'revoke') {
      assert.ok(!activeAccount(email) && !auth.isEmailAllowed(email));
      assert.equal((await login()).status, 401);
      assert.equal((await auth.requestOtp(email)).error, 'email-not-allowed');
      assert.equal((await write({ ...change, disabled: false })).status, 200);
    }
    assert.ok(!original.session.active() && !auth.verifyOtp(email, code.debugCode).ok);
    assert.ok(activeAccount(email));
  }
});

test('reset replaces the verifier, blocks wildcard fallback and defeats concurrent stale activation', async () => {
  const { member } = await enrolled();
  const original = watched(email);
  const reset = () => write({ action: 'reset', id: member.id });
  await unavailable(reset);
  assert.ok(original.session.active());
  const first = await reset();
  assert.equal(first.status, 200);
  assert.equal(original.closed(), 1);
  assert.ok(!auth.isEmailAllowed(email));
  assert.equal((await login()).status, 401);
  const { activateAccount } = await import('../dist/departmentAccounts.js');
  const delayed = activateAccount(first.body.activationToken, password);
  const second = await reset();
  assert.equal(second.status, 200);
  assert.equal((await delayed).error, 'invalid-activation');
  assert.equal((await activate(first.body.activationToken)).body.error, 'invalid-activation');
  assert.equal((await activate(second.body.activationToken)).status, 200);
});

test('change password needs a current account and password, then revokes every browser', async () => {
  await enrolled();
  const a = watched(email), b = watched(email);
  const next = randomBytes(24).toString('hex');
  const change = (token, currentPassword = password) => api('auth/change-password', { currentPassword, password: next }, token);
  assert.equal((await change(admin)).status, 403);
  assert.equal((await change(auth.issueSession('domain@example.test', 'host'))).status, 403);
  assert.equal((await change(a.token, 'wrong')).body.error, 'invalid-login');
  await unavailable(() => change(a.token));
  assert.ok(a.session.active());
  const response = await change(a.token);
  assert.equal(response.status, 200);
  assert.ok(response.cookie.includes('Max-Age=0'));
  assert.equal(a.closed() + b.closed(), 2);
  assert.equal((await login()).status, 401);
  assert.equal((await login(next)).status, 200);
});

test('removing then restoring a domain never resurrects a session or pending OTP', async () => {
  const address = 'temporary@example.test';
  const temp = watched(address);
  const challenge = await auth.requestOtp(address);
  for (const allowedDomains of [[], ['*']]) {
    assert.equal((await api('admin/config', { allowedDomains }, admin, 'PUT')).status, 200);
  }
  assert.equal(temp.closed(), 1);
  assert.ok(!temp.session.active());
  assert.ok(!auth.verifyOtp(address, challenge.debugCode).ok);
});

test('an OIDC flow started before a policy transition cannot resume after it', async t => {
  const issuer = 'https://id.example.test';
  Object.assign(process.env, { OIDC_ENABLED: '1', OIDC_ISSUER: issuer, OIDC_ORIGIN: 'https://room.example.test',
    OIDC_CLIENT_ID: 'room', OIDC_CLIENT_SECRET: randomBytes(16).toString('hex'),
    OIDC_ADMIN_GROUP: 'owners', OIDC_HOST_GROUP: 'hosts' });
  t.after(() => { process.env.OIDC_ENABLED = '0'; });
  let exchanges = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url) === issuer + '/.well-known/openid-configuration') return Response.json({ issuer,
      authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', jwks_uri: issuer + '/keys' });
    exchanges++;
    return new Response(null, { status: 400 });
  });
  const headers = {};
  const res = { setHeader(k, v) { headers[k] = v; }, writeHead(_, h) { Object.assign(headers, h); }, end() {} };
  await handleApi({ url: '/api/auth/oidc/start', method: 'GET', headers: {} }, res, {});
  const cookie = headers['set-cookie'].split(';')[0];
  const state = new URL(headers.location).searchParams.get('state');
  for (const managed of [true, false]) await write({ action: 'policy', managed });
  await handleApi({ url: `/api/auth/oidc/callback?code=unused&state=${state}`, method: 'GET', headers: { cookie } }, res, {});
  assert.equal(exchanges, 0);
});

test('a disabled or revoked pending account needs a fresh activation link even after re-enable', async () => {
  const { member, dept, token } = await pending();
  let link = token;
  for (const change of [{ action: 'lock', id: member.id }, { action: 'department', ...dept }, { action: 'revoke', id: member.id }]) {
    if (change.action === 'revoke') await write(change);
    else for (const disabled of [true, false]) await write({ ...change, disabled });
    assert.equal((await activate(link)).body.error, 'invalid-activation');
    assert.equal((await listing()).accounts[0].pending, true);
    link = (await write({ action: 'reset', id: member.id })).body.activationToken;
  }
  assert.equal((await activate(link)).status, 200);
});

test('same-tick OTP deliveries cannot cross a revoke', async () => {
  const { member } = await enrolled();
  const { updateDirectory } = await import('../dist/departmentAccounts.js');
  const now = Date.now();
  Date.now.mock.mockImplementation(() => now);
  const first = auth.requestOtp(email);
  updateDirectory({ action: 'revoke', id: member.id, revision: store.data.directory.revision });
  const second = auth.requestOtp(email);
  assert.ok(!(await first).ok);
  const code = await second;
  assert.ok(code.ok && auth.verifyOtp(email, code.debugCode).ok);
});

test('password work cannot race a revoke or let a logged-out user change a password', async () => {
  const { member } = await enrolled();
  const pendingLogin = login();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await login()).status, 429);
  await write({ action: 'revoke', id: member.id });
  assert.equal((await pendingLogin).status, 401);
  const browser = watched(email);
  const change = api('auth/change-password', { currentPassword: password, password: randomBytes(24).toString('hex') }, browser.token);
  await new Promise(resolve => setImmediate(resolve));
  auth.revokeSession(browser.token);
  assert.equal((await change).status, 401);
  assert.equal((await login()).status, 200);
});

test('malformed or conflicting directory data fails closed at restart', async () => {
  const { member } = await pending();
  const saved = JSON.parse(disk());
  const { writeFileSync } = await import('node:fs');
  try {
    for (const [index, invalid] of [{ email: owner }, { role: 'admin' }, { departmentId: member.id },
      { passwordHash: 'bad' }, { activation: { digest: 'bad' } }].entries()) {
      const broken = structuredClone(saved);
      Object.assign(broken.directory.accounts[0], invalid);
      writeFileSync(join(dir, 'openroom.json'), JSON.stringify(broken));
      await assert.rejects(import(`../dist/store.js?broken=${index}`), /Invalid openroom.json structure/);
    }
  } finally { store.save(); }
});

test('one failed socket close cannot prevent revocation of the remaining sockets', async () => {
  const { member } = await enrolled();
  const first = auth.validateSession(auth.issueSession(email, 'host'));
  const stop = auth.watchSession(first, () => { throw new Error('private socket detail'); });
  const last = watched(email);
  try {
    const response = await write({ action: 'revoke', id: member.id });
    assert.equal(response.status, 200);
    assert.ok(!first.active() && !last.session.active());
    assert.equal(last.closed(), 1);
  } finally { stop(); }
});

test('renaming an enabled department preserves member sessions and pending OTPs', async () => {
  const { dept } = await enrolled();
  const browser = watched(email);
  const code = await auth.requestOtp(email);
  assert.ok(code.ok);
  assert.equal((await write({ action: 'department', ...dept, name: 'Sales' })).status, 200);
  assert.equal(browser.closed(), 0);
  assert.equal((await api('auth/me', undefined, browser.token)).body.account.departmentName, 'Sales');
  assert.ok(auth.verifyOtp(email, code.debugCode).ok);
});

test('activation merges into the latest directory without losing a concurrent provisioning', async () => {
  const { token, dept } = await pending();
  const { activateAccount } = await import('../dist/departmentAccounts.js');
  const activation = activateAccount(token, password);
  const other = 'other@example.test';
  assert.equal((await write({ ...account(dept.id), email: other })).status, 200);
  assert.deepEqual(await activation, { ok: true });
  const saved = JSON.parse(disk()).directory;
  assert.ok(saved.accounts.find(a => a.email === other).activation);
  assert.ok(saved.accounts.find(a => a.email === email).passwordHash);
  assert.deepEqual(saved.audit.map(a => a.action), ['activate', 'account', 'account', 'department']);
  assert.equal(saved.revision, 4);
});

test('password change retains unrelated updates and audits change-password', async () => {
  await enrolled();
  const { changePassword } = await import('../dist/departmentAccounts.js');
  const browser = watched(email);
  const next = randomBytes(24).toString('hex');
  const changing = changePassword(browser.session, password, next);
  assert.equal((await write({ action: 'policy', managed: true })).status, 200);
  assert.deepEqual(await changing, { ok: true });
  const saved = JSON.parse(disk()).directory;
  assert.equal(saved.managed, true);
  assert.deepEqual(saved.audit.slice(0, 2).map(a => a.action), ['change-password', 'policy']);
  assert.equal(browser.closed(), 1);
  assert.equal((await login(next)).status, 200);
});

test('password sign-in survives unrelated writes but not revocation or a disable-enable cycle', async () => {
  const { member, dept } = await enrolled();
  const { updateDirectory } = await import('../dist/departmentAccounts.js');
  const duringLogin = async (...changes) => {
    const signingIn = login();
    await new Promise(resolve => setImmediate(resolve)); // request body read, verifier in flight
    for (const change of changes) {
      assert.ok(updateDirectory({ revision: store.data.directory.revision, ...change }).ok);
    }
    return signingIn;
  };
  const success = await duringLogin({ action: 'department', name: 'Other' });
  assert.equal(success.status, 200);
  assert.ok(auth.validateSession(cookieToken(success)));
  for (const action of ['revoke', 'lock', 'department']) {
    const change = { action, ...(action === 'department' ? dept : { id: member.id }) };
    const response = action === 'revoke' ? await duringLogin(change)
      : await duringLogin({ ...change, disabled: true }, { ...change, disabled: false });
    assert.equal(response.status, 401, action);
    assert.ok(!response.cookie);
  }
  assert.equal((await login()).status, 200);
});

test('the audit distinguishes unlocking an account from locking it', async () => {
  const { member } = await pending();
  for (const disabled of [true, false]) {
    assert.equal((await write({ action: 'lock', id: member.id, disabled })).status, 200);
  }
  const { audit } = JSON.parse(disk()).directory;
  assert.deepEqual(audit.slice(0, 2).map(a => a.action), ['unlock', 'lock']);
});

test('handover audits persist bounded owner IDs alongside legacy entries', async () => {
  const { recordAction } = await import('../dist/departmentAccounts.js');
  const { member, dept } = await pending();
  assert.equal((await write({ ...account(dept.id), email: 'next@example.test' })).status, 200);
  const handover = { fromOwnerId: member.id, toOwnerId: (await listing()).accounts[0].id };
  recordAction('transfer', 'room-1', handover);
  store.save();
  const { store: restarted } = await import('../dist/store.js?handover');
  const [entry, previous] = restarted.data.directory.audit;
  assert.deepEqual(entry, { at: entry.at, action: 'transfer', target: 'room-1', ...handover });
  assert.ok(!('fromOwnerId' in previous) && !('toOwnerId' in previous));
  const before = await listing();
  for (const field of ['fromOwnerId', 'toOwnerId']) {
    assert.throws(() => recordAction('transfer', 'room-1', { ...handover, [field]: 'x'.repeat(1024) }));
  }
  assert.deepEqual(await listing(), before);
});
