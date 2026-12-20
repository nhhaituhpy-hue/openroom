// Self-contained Node 22 integration test. No delivery provider or server logs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { io } from 'socket.io-client';

const port = Number(process.env.PORT || 3000);
const origin = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(join(tmpdir(), 'openroom-sessions-'));
const admin = 'admin@example.test';
const host = 'host@example.test';
const headers = { origin, 'x-openroom': '1' };
const sockets = [];
let server;

function connect(cookie = '', extra = {}, transport = 'websocket') {
  const socket = io(origin, {
    transports: [transport], forceNew: true, reconnection: false, timeout: 2000,
    extraHeaders: { origin, cookie, ...extra },
  });
  sockets.push(socket);
  return socket;
}
const joinRoom = (s, data) => s.timeout(3000).emitWithAck('join', { displayName: 'Fixture', ...data });
const disconnected = s => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('live access not terminated')), 4000);
  s.once('disconnect', () => { clearTimeout(timer); resolve(); });
});

async function start(extra = {}) {
  const probe = createServer();
  probe.listen(port, '127.0.0.1');
  await once(probe, 'listening');
  await new Promise(resolve => probe.close(resolve));
  server = spawn(process.execPath, ['dist/index.js'], {
    cwd: new URL('../server/', import.meta.url), stdio: 'ignore',
    env: {
      DATA_DIR: dir, HOST: '127.0.0.1', PORT: String(port), ANNOUNCED_IP: '127.0.0.1',
      RTC_MIN_PORT: process.env.RTC_MIN_PORT || '53000', RTC_MAX_PORT: process.env.RTC_MAX_PORT || '53040', MEDIA_WORKERS: '1',
      LOG_OTP: '1', OTP_RATE_LIMIT_SECONDS: '0.001', ...extra,
    },
  });
  for (let n = 0; n < 100; n++) {
    await delay(50);
    assert.equal(server.exitCode, null, 'isolated server exited');
    if ((await fetch(`${origin}/health`).catch(() => null))?.ok) return;
  }
  throw new Error('server unavailable');
}
async function stop() {
  if (server?.exitCode === null && !server.signalCode) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
}
function request(path, cookie = '', body, extra = {}, method = body ? 'POST' : 'GET') {
  return fetch(`${origin}/api/${path}`, {
    method, headers: { ...headers, cookie, 'content-type': 'application/json', ...extra },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
async function login(email, seconds = 43200, prior = '') {
  const { debugCode } = await (await request('auth/request-otp', '', { email })).json();
  assert.ok(debugCode, 'OTP available on disposable server only');
  const response = await request('auth/verify-otp', prior, { email, code: debugCode });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.ok(!('token' in result), 'verification JSON must not disclose the session');
  const raw = response.headers.get('set-cookie');
  assert.ok(raw?.startsWith('__Host-openroom='));
  const [cookie, ...attrs] = raw.split('; ');
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', `Max-Age=${seconds}`]) {
    assert.ok(attrs.includes(attr), `missing ${attr}`);
  }
  assert.ok(!/domain=/i.test(raw));
  assert.equal((await request('auth/me', cookie)).status, 200);
  return cookie;
}

try {
  const legacy = randomBytes(32).toString('hex');
  const file = join(dir, 'openroom.json');
  function checkSnapshot(...cookies) {
    const raw = readFileSync(file, 'utf8');
    const snapshot = JSON.parse(raw);
    assert.ok(!('sessions' in snapshot) && !('otp' in snapshot) && !raw.includes(legacy));
    for (const cookie of cookies) {
      const token = cookie.split('=')[1];
      const digest = createHash('sha256').update(token).digest('hex');
      assert.ok(!raw.includes(token) && !raw.includes(digest), 'session material on disk');
    }
  }
  writeFileSync(file, JSON.stringify({
    admin: { configured: false, email: '', allowedDomains: [] },
    sessions: { [legacy]: { email: admin, role: 'admin', expiresAt: Date.now() + 60000 } },
  }));
  await start();
  checkSnapshot();
  assert.equal((await request('auth/me', `__Host-openroom=${legacy}`)).status, 401);
  assert.equal((await request('admin/setup', '', { name: 'Workshop', password: randomBytes(24).toString('hex'), adminEmail: admin, allowedDomains: ['example.test'] })).status, 200);
  const a = await login(admin);
  const h = await login(host);
  checkSnapshot(a, h);
  const bearer = { authorization: `Bearer ${a.split('=')[1]}` };
  assert.equal((await request('auth/me', '', undefined, bearer)).status, 401);
  assert.equal((await request('auth/me', '__Host-openroom=constructor')).status, 401);
  const upload = await request('recordings', h, 'fixture', { 'content-type': 'video/webm' });
  assert.equal(upload.status, 200);
  const recording = `recordings/${(await upload.json()).id}`;
  assert.equal((await request(recording, h)).status, 401);
  assert.equal((await request(recording, '', undefined, bearer)).status, 401);
  assert.equal(await (await request(recording, a)).text(), 'fixture');
  console.log('PASS: OTP, protected cookie, expiry settings and recording permissions');

  const foreign = 'http://127.0.0.1:1';
  for (const extra of [{ origin: foreign }, { origin: 'null' }, { origin: '' }, { 'x-openroom': '' }]) {
    assert.equal((await request('auth/logout', a, {}, extra)).status, 403);
    assert.equal((await request('auth/request-otp', '', { email: host }, extra)).status, 403);
    assert.equal((await request('recordings', h, 'fixture', extra)).status, 403);
    assert.equal((await request(recording, a, undefined, extra, 'DELETE')).status, 403);
  }
  const cors = await request('auth/me', a, undefined, { origin: foreign });
  assert.equal(cors.headers.has('access-control-allow-origin'), false);
  assert.equal((await request('auth/me', a)).status, 200);
  assert.equal((await request(recording, a)).status, 200);
  console.log('PASS: cross-origin writes, missing CSRF header and wildcard CORS rejected');

  const { roomId, inviteCode } = await (await request('rooms', h, { name: 'Fixture' })).json();
  const role = { role: 'host', roomId };
  assert.equal((await request('auth/me', `${a}; ${h}`)).status, 401);
  const guest = connect();
  assert.equal((await joinRoom(guest, { inviteCode })).canSpeak, false);
  assert.equal((await joinRoom(connect(), { ...role, token: h.split('=')[1] })).error, 'unauthorized');
  const owner = connect(h);
  assert.equal((await joinRoom(owner, role)).role, 'host');
  const other = await login('other@example.test');
  assert.equal((await joinRoom(connect(other), role)).error, 'forbidden');
  const moderator = connect(a, {}, 'polling');
  assert.equal((await joinRoom(moderator, role)).role, 'host');
  for (const transport of ['websocket', 'polling']) {
    const denied = connect(h, { origin: foreign }, transport);
    const outcome = await Promise.race(['connect_error', 'connect'].map(e => new Promise(r => denied.once(e, () => r(e)))));
    assert.equal(outcome, 'connect_error');
  }
  console.log('PASS: cookie-only host, admin, owner checks and guest access on Socket.IO');

  // Removing a guest ends one connection, not the invitation or the room.
  const remove = (s, id) => s.timeout(2000).emitWithAck('participant:remove', { peerId: id });
  const target = connect();
  assert.equal((await joinRoom(target, { inviteCode })).role, 'guest');
  assert.equal((await remove(guest, target.id)).error, 'forbidden');
  assert.equal((await remove(owner, moderator.id)).error, 'not-guest');
  assert.equal((await remove(owner, owner.id)).error, 'not-guest');
  const separate = await (await request('rooms', h, { name: 'Separate room' })).json();
  const outside = connect();
  assert.equal((await joinRoom(outside, { inviteCode: separate.inviteCode })).role, 'guest');
  assert.equal((await remove(owner, outside.id)).error, 'not-guest');
  assert.ok(target.connected && outside.connected && moderator.connected);
  const targetId = target.id;
  let notified = false, left = false;
  target.once('participant:removed', () => { notified = true; });
  owner.on('peerLeft', id => { if (id === targetId) left = true; });
  const gone = disconnected(target);
  assert.equal((await remove(owner, targetId)).ok, true);
  await gone;
  assert.ok(notified && left);
  assert.equal((await remove(owner, targetId)).error, 'not-guest');
  assert.ok(guest.connected && outside.connected && moderator.connected);
  const returning = connect();
  assert.equal((await joinRoom(returning, { inviteCode })).canSpeak, false);
  returning.close(); outside.close();
  console.log('PASS: only a current host can remove a guest in the same room; rejoin is listen-only');

  // Signing in again in the same browser replaces its prior session, not other devices.
  const replaced = await login(host);
  const previous = connect(replaced);
  assert.equal((await joinRoom(previous, role)).role, 'host');
  const rotating = disconnected(previous);
  const second = await login(host, 43200, replaced);
  assert.equal((await request('auth/me', replaced)).status, 401);
  await rotating;
  const another = connect(second);
  assert.equal((await joinRoom(another, role)).role, 'host');
  // Block replacement at the final path, regardless of the private temp filename.
  async function logoutWithoutStorage(path, cookie) {
    const backup = `${file}.saved`;
    renameSync(file, backup);
    try {
      mkdirSync(file);
      // Positive control: a real settings write must fail, but logout must still work.
      const { driveRevision } = await (await request('admin/config', a)).json();
      assert.ok(driveRevision);
      const failed = await request('admin/config', a, { driveFolderId: 'blocked', driveRevision }, {}, 'PUT');
      assert.equal(failed.status, 500);
      return await request(path, cookie, {});
    } finally {
      rmSync(file, { recursive: true, force: true });
      renameSync(backup, file);
    }
  }

  // Start an authenticated write before logout and finish its body afterwards.
  let stream;
  const pending = fetch(`${origin}/api/rooms`, {
    method: 'POST', headers: { ...headers, cookie: second }, duplex: 'half',
    body: new ReadableStream({ start(c) { stream = c; c.enqueue(Buffer.from('{')); } }),
  });
  await delay(100);
  const single = disconnected(another);
  const logout = await logoutWithoutStorage('auth/logout', second);
  assert.equal(logout.status, 200);
  assert.ok(logout.headers.get('set-cookie')?.includes('Max-Age=0'));
  checkSnapshot(a, h, second, other);
  await single;
  stream.enqueue(Buffer.from('}'));
  stream.close();
  assert.equal((await pending).status, 401);
  assert.equal(owner.connected, true);
  assert.equal((await request('auth/me', h)).status, 200);
  assert.equal((await request('auth/logout', second, {})).status, 200, 'logout retry is idempotent');
  assert.equal((await request('auth/me', second)).status, 401);
  const third = await login(host);
  const sibling = connect(third);
  assert.equal((await joinRoom(sibling, role)).role, 'host');
  const done = Promise.all([disconnected(owner), disconnected(sibling)]);
  const all = await logoutWithoutStorage('auth/logout-all', h);
  assert.equal(all.status, 200);
  assert.ok(all.headers.get('set-cookie')?.includes('Max-Age=0'));
  checkSnapshot(a, h, second, third, other);
  await done;
  assert.equal((await joinRoom(connect(third), role)).error, 'unauthorized');
  assert.equal((await request('auth/me', h)).status, 401);
  assert.equal((await request('auth/me', third)).status, 401);
  assert.equal((await request('auth/logout-all', h, {})).status, 401, 'revoked session cannot repeat account logout');
  assert.equal((await request('auth/me', a)).status, 200);
  assert.ok(guest.connected && moderator.connected);
  assert.equal((await request('auth/logout-all', '', {})).status, 401);
  console.log('PASS: single and account-wide logout stop only matching hosts even when writes fail');

  const adminGone = disconnected(moderator);
  assert.equal((await request('auth/logout-all', a, {})).status, 200);
  await adminGone;
  assert.equal((await request(recording, a)).status, 401);
  assert.equal((await request('auth/me', other)).status, 200);
  const pendingOtp = await (await request('auth/request-otp', '', { email: host })).json();
  assert.ok(pendingOtp.debugCode);
  await stop();
  checkSnapshot(a, h, second, third, other);
  assert.ok(!readFileSync(file, 'utf8').includes(JSON.stringify(pendingOtp.debugCode)), 'pending OTP on disk');
  await start({ SESSION_TTL_HOURS: '0.0006' });
  assert.equal((await request('auth/me', third)).status, 401);
  assert.equal((await request('auth/me', other)).status, 401, 'restart must invalidate an active session');
  assert.equal((await joinRoom(connect(other), role)).error, 'unauthorized');
  assert.equal((await request('auth/verify-otp', '', { email: host, code: pendingOtp.debugCode })).status, 401);
  const freshAdmin = await login(admin, 2);
  assert.equal(await (await request(recording, freshAdmin)).text(), 'fixture');
  const expiring = await login(host, 2);
  const live = connect(expiring);
  assert.equal((await joinRoom(live, role)).role, 'host');
  assert.ok((await live.timeout(1500).emitWithAck('meeting:pause', { until: null })).clock.pause);
  await disconnected(live);
  assert.equal((await request('auth/me', expiring)).status, 401);
  assert.equal((await joinRoom(connect(expiring), role)).error, 'unauthorized');
  checkSnapshot(freshAdmin, expiring);
  console.log('PASS: restart clears sessions and OTPs, retains rooms and recordings; idle expiry, no replay');
} finally {
  sockets.forEach(s => s.close());
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
