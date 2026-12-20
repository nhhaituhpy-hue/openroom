import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const dir = mkdtempSync(join(tmpdir(), 'legacy-operator-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const email = 'owner@example.com';
const fromEmail = 'Class <mail@example.com>';
const legacy = {
  admin: { configured: true, email, allowedDomains: ['example.com'], fromEmail, setupAt: 100, driveFolderId: 'lesson' },
  rooms: { LESSON: { roomId: 'r1', name: 'Class', hostEmail: email, inviteCode: 'LESSON', waitingRoom: true } },
  meetings: { r1: { roomId: 'r1', hostEmail: email, events: [], joins: 4, uniqueNames: [] } },
  recordings: { rec: { roomId: 'r1', name: 'lesson.webm', size: 15 } },
  retentionDays: 45, downloads: [],
};
const dataFile = join(dir, 'openroom.json');
writeFileSync(dataFile, JSON.stringify(legacy), { mode: 0o600 });
const key = randomBytes(32);
const nonce = randomBytes(12);
const providerKey = 're_' + randomBytes(20).toString('hex');
const cipher = createCipheriv('aes-256-gcm', key, nonce);
cipher.setAAD(Buffer.from('openroom:resend:v1'));
const encrypted = Buffer.concat([cipher.update(providerKey), cipher.final()]);
const vault = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
writeFileSync(join(dir, 'mail.vault'), vault, { mode: 0o600 });
Object.assign(process.env, { DATA_DIR: dir, LOG_OTP: '0', SMTP_HOST: '', RESEND_API_KEY: '',
  MAIL_VAULT_KEY: key.toString('hex'), SETUP_RESET_ID: 'new-install', SETUP_LOCKED: '0' });
const { handleApi } = await import('../dist/httpApi.js');
const password = randomBytes(24).toString('base64url');
async function call(path, body, cookie = '') {
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
    url: '/api/' + path, method: body ? 'POST' : 'GET',
    headers: { host: 'localhost', origin: 'http://localhost', cookie, 'x-openroom': '1' },
  });
  const result = {};
  await handleApi(req, {
    setHeader(k, v) { if (k.toLowerCase() === 'set-cookie') result.cookie = v.split(';')[0]; },
    writeHead(s) { result.status = s; },
    end(text) {
      assert.ok(!text.includes(providerKey) && !text.includes(password) && !text.includes('passwordHash'));
      result.body = JSON.parse(text);
    },
  }, {});
  return result;
}

test('upgrade populated pre-password store: existing Resend OTP, enroll once, preserve administrator and records', async t => {
  let code;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.ok(opts.headers.Authorization === `Bearer ${providerKey}`);
    const message = JSON.parse(opts.body);
    assert.deepEqual(message.to, [email]);
    assert.equal(message.from, fromEmail);
    code = message.html.match(/>(\d{6})</)?.[1];
    return Response.json({ id: 'accepted' });
  });
  const status = (await call('admin/status')).body;
  assert.equal(status.hasPassword, false);
  assert.equal(status.setupOpen, false);
  assert.equal(status.emailProvider, 'resend');
  assert.ok(!existsSync(join(dir, 'first-run.json')));
  assert.equal((await call('admin/setup', { adminEmail: email, name: 'Other', password })).status, 403);
  assert.equal((await call('admin/password', { password })).status, 401);
  const request = await call('auth/request-otp', { email });
  assert.ok(code && request.status === 200 && !('debugCode' in request.body));
  const verified = await call('auth/verify-otp', { email, code });
  assert.equal(verified.body.role, 'admin');
  assert.equal((await call('admin/password', { password }, verified.cookie)).status, 200);
  assert.equal((await call('admin/password', { password }, verified.cookie)).status, 409);
  const saved = JSON.parse(readFileSync(dataFile));
  assert.ok(saved.admin.passwordHash && !JSON.stringify(saved).includes(password));
  delete saved.admin.passwordHash;
  assert.deepEqual(saved, legacy);
  assert.ok(vault.equals(readFileSync(join(dir, 'mail.vault'))));
  const login = await call('auth/password', { email, password });
  assert.equal(login.status, 200);
  assert.equal((await call('admin/config', null, login.cookie)).body.emailProvider, 'resend');
});
