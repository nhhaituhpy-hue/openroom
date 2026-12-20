import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'owner-'));
after(() => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { DATA_DIR: dir, SETUP_LOCKED: '0', SETUP_WINDOW_MINUTES: '15', SETUP_RESET_ID: '',
  LOG_OTP: '0', SMTP_HOST: '', RESEND_API_KEY: '', FROM_EMAIL: 'Admin <mail@example.com>' });
const { handleApi } = await import('../dist/httpApi.js');
const { store } = await import('../dist/store.js');
const { issueSession } = await import('../dist/auth.js');
const email = 'owner@example.com';
const password = 'Mật khẩu ' + randomBytes(24).toString('hex');
const owner = { adminEmail: email, name: 'My class', password };
async function api(path, data, cookie = '', origin = 'http://localhost') {
  const bytes = Buffer.from(JSON.stringify(data ?? {}));
  const split = bytes.indexOf('ậ') + 1;
  const chunks = path === 'admin/setup' && split ? [bytes.subarray(0, split), bytes.subarray(split)] : [bytes];
  const req = Object.assign(Readable.from(chunks), {
    method: data ? 'POST' : 'GET', url: '/api/' + path,
    headers: { host: 'localhost', origin, cookie, 'x-openroom': '1' },
  });
  const result = {};
  await handleApi(req, {
    setHeader(k, v) { if (k.toLowerCase() === 'set-cookie') result.cookie = v; },
    writeHead(s) { result.status = s; },
    end(text) { result.body = JSON.parse(text); assert.ok(!text.includes(password) && !text.includes('passwordHash')); },
  }, {});
  return result;
}

test('first owner: no mail, one atomic winner, password sign-in through normal cookies', async () => {
  const path = 'admin/setup';
  assert.equal((await api(path, owner, '', 'https://wrong.example.com')).status, 403);
  assert.equal((await api(path, { ...owner, password: 'short' })).body.error, 'weak-password');
  assert.equal((await api(path, { ...owner, name: ' ' })).body.error, 'invalid-name');
  assert.equal((await api(path, { adminEmail: email, allowedDomains: ['*'] })).status, 400);
  assert.equal((await api('admin/status')).body.setupOpen, true);
  const attempts = await Promise.all([api(path, owner), api(path, owner)]);
  assert.equal(attempts.filter(r => r.status === 200).length, 1);
  const first = attempts.find(r => r.status === 200);
  assert.ok(first.cookie.startsWith('__Host-openroom=') && first.cookie.includes('HttpOnly; Secure; SameSite=Strict'));
  assert.deepEqual(first.body, { ok: true });
  const cookie = first.cookie.split(';')[0];
  assert.equal((await api('auth/me', null, cookie)).body.role, 'admin');
  assert.equal((await api('admin/status')).body.setupOpen, false);
  assert.equal((await api(path, owner)).status, 403);
  assert.deepEqual(store.data.admin.allowedDomains, []);
  assert.equal((await api('admin/config', null, cookie)).body.name, owner.name);
  const db = join(dir, 'openroom.json');
  assert.equal(statSync(db).mode & 0o777, 0o600);
  assert.ok(!readFileSync(db, 'utf8').includes(password));
  assert.equal((await api('auth/logout', {}, cookie)).status, 200);
  assert.equal((await api('auth/me', null, cookie)).status, 401);
  assert.equal((await api('auth/password', { email, password: password + 'x' })).status, 401);
  const prior = await api('auth/password', { email, password });
  assert.equal(prior.status, 200, 'split UTF-8 claim must allow intact password login');
  const old = prior.cookie.split(';')[0];
  const login = await api('auth/password', { email, password }, old);
  assert.equal((await api('auth/me', null, old)).status, 401);
  assert.equal(login.status, 200);
  assert.equal((await api('auth/me', null, login.cookie.split(';')[0])).body.role, 'admin');
  assert.equal((await api('admin/password', { password }, cookie)).status, 401);
  assert.equal((await api('admin/password', { password }, login.cookie.split(';')[0])).status, 409);
  assert.equal((await api('admin/password', { password }, `__Host-openroom=${issueSession('other@example.com', 'host')}`)).status, 401);
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { store } from './dist/store.js';
    import { setupOpen, verifyPassword } from './dist/owner.js';
    if (setupOpen() || !await verifyPassword(process.env.FIXTURE, store.data.admin.passwordHash)) process.exit(1);
  `], { cwd: new URL('../', import.meta.url), env: { ...process.env, FIXTURE: password, SETUP_RESET_ID: 'changed' } });
  assert.equal(r.status, 0);
});

test('the original first-boot window survives restarts and rearming is explicit', async () => {
  const { setupDeadline } = await import('../dist/owner.js');
  const { strongPassword } = await import('../dist/adminFields.js');
  const sub = join(dir, 'new');
  const end = setupDeadline(sub, {}, 100);
  assert.equal(end, 900100);
  assert.equal(setupDeadline(sub, {}, end + 1), end);
  assert.equal(setupDeadline(sub, { SETUP_WINDOW_MINUTES: '0' }, end), 0);
  const reset = { SETUP_RESET_ID: 'once', SETUP_WINDOW_MINUTES: '1' };
  assert.equal(setupDeadline(sub, reset, end), end + 60000);
  assert.equal(setupDeadline(sub, reset, end + 80000), end + 60000);
  assert.equal(setupDeadline(sub, {}, end + 90000), end + 60000);
  for (const weak of ['password123456789', 'a'.repeat(30), 'only 14 chars!', 'x'.repeat(130)]) assert.ok(!strongPassword(weak));
});

test('locked or expired setup denies both status and direct POST without writing an admin', () => {
  for (const [id, env] of [['locked', { SETUP_LOCKED: '1' }], ['expired', {}]]) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { handleApi } from './dist/httpApi.js';
      import { store } from './dist/store.js';
      import { Readable } from 'node:stream';
      const now = Date.now(); if (!Number(process.env.SETUP_LOCKED)) Date.now = () => now + 16 * 60000;
      for (const method of ['GET', 'POST']) {
        const req = Object.assign(Readable.from(['{}']), { method, url: method==='GET'?'/api/admin/status':'/api/admin/setup',
          headers:{host:'localhost',origin:'http://localhost','x-openroom':'1'} });
        let status, payload;
        await handleApi(req,{setHeader(){},writeHead(s){status=s;},end(d){payload=JSON.parse(d);}},{});
        if (method==='GET' ? payload.setupOpen !== false : status !== 403) process.exit(2);
      }
      if (store.data.admin.configured) process.exit(3);
    `], { cwd: new URL('../', import.meta.url), env: { ...process.env, DATA_DIR: join(dir, id), ...env } });
    assert.equal(child.status, 0);
  }
});
