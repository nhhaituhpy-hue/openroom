// A disposable, loopback-only integration test. Local OTP only; no mail or server logs.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const dir = mkdtempSync(join(tmpdir(), 'openroom-invites-'));
const port = '31012';
const base = `http://127.0.0.1:${port}`;
const key = () => randomBytes(32).toString('hex');
let owner;
const adminEmail = 'admin@example.test';
const hostEmail = 'owner@example.test';
const legacy = { roomId: 'legacy', inviteCode: 'LEGACY', name: 'Old', hostEmail, createdAt: Date.now() };
writeFileSync(join(dir, 'openroom.json'), JSON.stringify({
  admin: { configured: true, email: adminEmail, allowedDomains: ['example.test'] },
  rooms: { LEGACY: legacy },
  meetings: { legacy: { ...legacy, roomName: legacy.name, closedAt: null, peakPeers: 0, joins: 0, uniqueNames: [], events: [] } },
}), { mode: 0o600 });

let child;
const clients = [];
async function start() {
  child = spawn(process.execPath, [fileURLToPath(new URL('../server/dist/index.js', import.meta.url))], {
    env: { DATA_DIR: dir, HOST: '127.0.0.1', PORT: port, ANNOUNCED_IP: '127.0.0.1',
      RTC_MIN_PORT: '53200', RTC_MAX_PORT: '53240', MEDIA_WORKERS: '1', LOG_OTP: '1' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  await new Promise((resolve, reject) => {
    child.once('exit', () => reject(new Error('Test server exited before listening')));
    child.stdout.on('data', chunk => { if (chunk.includes('OpenRoom listening')) resolve(); });
  });
  owner = await login(hostEmail); // Sessions need not survive a restart.
}
async function stop() {
  for (const c of clients.splice(0)) c.close();
  if (child && child.exitCode === null && !child.signalCode) {
    const done = once(child, 'exit');
    child.kill();
    await done;
  }
}
function client(cookie = '') {
  const socket = io(base, { extraHeaders: { origin: base, cookie }, transports: ['websocket'], reconnection: false, forceNew: true });
  clients.push(socket);
  return socket;
}
const eventOnce = (socket, event) => once(socket, event, { signal: AbortSignal.timeout(5000) });
const request = (socket, event, data = {}) => socket.timeout(3000).emitWithAck(event, data);
const guest = (socket, inviteCode) => request(socket, 'join', { inviteCode, displayName: 'Visitor' });
const host = (socket, roomId) => request(socket, 'join', { roomId, role: 'host', displayName: 'Teacher' });
function fetchApi(path, body, cookie, extra = {}) {
  return fetch(`${base}/api/${path}`, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { origin: base, 'x-openroom': '1', 'content-type': 'application/json', cookie: cookie ?? '', ...extra },
  });
}
async function login(email) {
  const { debugCode } = await api('auth/request-otp', { email }, null);
  assert.ok(debugCode, 'disposable OTP unavailable');
  const response = await fetchApi('auth/verify-otp', { email, code: debugCode });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie?.startsWith('__Host-openroom='));
  return cookie;
}
async function api(path, body, cookie = owner) {
  const response = await fetchApi(path, body, cookie);
  return { ...await response.json(), status: response.status };
}
const lookup = code => api(`invites/${code}`, undefined, null);

try {
  await start();
  assert.equal((await guest(client(), legacy.inviteCode)).canSpeak, false);
  const expiring = await api('rooms', { inviteExpiresAt: Date.now() + 400 });
  assert.equal((await lookup(expiring.inviteCode)).valid, true);
  await sleep(450);
  assert.equal((await lookup(expiring.inviteCode)).status, 404, 'expired link no longer resolves');
  assert.equal((await guest(client(), expiring.inviteCode)).error, 'invalid-invite');
  assert.equal((await host(client(owner), expiring.roomId)).ok, true);
  assert.equal((await api('rooms', { inviteExpiresAt: -1 })).status, 400);
  assert.equal((await api('rooms', { inviteExpiresAt: 'tomorrow' })).status, 400);
  console.log('PASS expiry, legacy guest, host access');

  const manage = (room, action, options = {}, actor = owner) => api(`rooms/${room.roomId}/access`, {
    inviteCode: room.inviteCode, action, ...options,
  }, actor);
  const other = await login('other@example.test');
  const admin = await login(adminEmail);
  const normal = await api('rooms', {});
  const deniedWrite = await fetchApi(`rooms/${normal.roomId}/access`,
    { inviteCode: normal.inviteCode, action: 'revoke' }, owner, { 'x-openroom': '' });
  assert.equal(deniedWrite.status, 403, 'access changes require CSRF protection');
  const listener = client();
  assert.equal((await guest(listener, normal.inviteCode)).canSpeak, false);
  assert.equal((await manage(normal, 'revoke', {}, other)).status, 403);
  assert.equal((await manage(normal, 'revoke', {}, null)).status, 401);
  assert.equal((await manage(normal, 'revoke')).ok, true);
  assert.equal((await lookup(normal.inviteCode)).status, 404);
  assert.equal((await guest(client(), normal.inviteCode)).error, 'invalid-invite');
  assert.equal((await request(listener, 'produce')).error, 'not-authorized', 'existing listener stays joined');
  assert.equal((await host(client(owner), normal.roomId)).ok, true);
  const replacement = await manage(normal, 'rotate', { inviteExpiresAt: Date.now() + 3600000 }, admin);
  assert.ok(replacement.ok && replacement.inviteCode !== normal.inviteCode);
  assert.equal((await manage(normal, 'revoke')).status, 409, 'stale tab cannot revoke new link');
  await stop();
  await start();
  assert.equal((await guest(client(), normal.inviteCode)).error, 'invalid-invite');
  assert.equal((await guest(client(), replacement.inviteCode)).canSpeak, false);
  assert.equal((await guest(client(), legacy.inviteCode)).canSpeak, false);
  console.log('PASS revocation, rotation, authorization, persisted restart');

  // Only the public mode commitment travels over HTTP or signaling, never a media key.
  const e2ee = key();
  const schedule = { name: 'Private', scheduledAt: Date.now() + 3600000, e2ee, waitingRoom: true };
  const secure = await api('rooms', schedule);
  assert.ok(secure.ok && secure.waitingRoom && secure.e2ee === e2ee);
  const replay = await api('rooms', schedule);
  assert.ok(replay.roomId === secure.roomId && replay.inviteExpiresAt === secure.inviteExpiresAt);
  assert.equal((await api('rooms', { ...schedule, waitingRoom: false })).status, 409);
  assert.equal((await api('rooms', { ...schedule, inviteExpiresAt: Date.now() + 7200000 })).status, 409);
  const info = await lookup(secure.inviteCode);
  assert.deepEqual(Object.keys(info).sort(), ['e2ee', 'status', 'valid', 'waitingRoom']);
  assert.ok(info.valid && info.waitingRoom && info.e2ee === e2ee);
  const candidate = client();
  const entry = { displayName: 'Visitor', inviteCode: secure.inviteCode };
  assert.equal((await request(candidate, 'join', entry)).error, 'e2ee-required');
  assert.equal((await request(candidate, 'join', { ...entry, e2ee: key() })).error, 'e2ee-required');
  assert.deepEqual(await request(candidate, 'join', { ...entry, e2ee }), { waiting: true });
  assert.equal((await request(candidate, 'createTransport', { direction: 'recv' })).error, 'not-joined');
  const moderator = client(owner);
  const ownerJoin = { role: 'host', displayName: 'Teacher', roomId: secure.roomId };
  const snapshot = await request(moderator, 'join', { ...ownerJoin, e2ee });
  assert.equal(snapshot.waiting.length, 1);
  assert.equal(snapshot.peers.length, 1);
  const pendingAdmission = eventOnce(candidate, 'admission');
  assert.ok((await request(moderator, 'waiting:decide', { id: snapshot.waiting[0].id, admit: true })).ok);
  const [accepted] = await pendingAdmission;
  assert.ok(accepted.ok && accepted.e2ee === e2ee && accepted.routerRtpCapabilities);
  assert.equal(accepted.canSpeak, false);
  assert.equal((await request(candidate, 'produce')).error, 'not-authorized');
  assert.ok((await manage(secure, 'revoke')).ok);
  moderator.close();
  assert.equal((await request(client(), 'join', { ...entry, e2ee })).error, 'invalid-invite');
  const owned = (await api('rooms')).rooms.find(r => r.roomId === secure.roomId);
  assert.ok(owned.inviteRevoked && owned.e2ee === e2ee);
  const returning = client(owner);
  assert.equal((await request(returning, 'join', ownerJoin)).error, 'e2ee-required');
  const reopened = await request(returning, 'join', { ...ownerJoin, e2ee: owned.e2ee });
  assert.ok(reopened.ok && reopened.role === 'host' && reopened.e2ee === e2ee);
  console.log('PASS protected waiting room, listener admission and host re-entry by ID after revocation');

  const locked = await api('rooms', { waitingRoom: true });
  const publicInfo = await lookup(locked.inviteCode);
  assert.equal(publicInfo.valid, true);
  assert.ok(!publicInfo.roomId && !publicInfo.name, 'waiting invite does not reveal room details');
  assert.equal((await api(`invites/${locked.inviteCode}`)).roomId, locked.roomId);
  const visitor = client();
  const before = (await (await fetch(base + '/health')).json()).rooms;
  assert.deepEqual(Object.keys(await guest(visitor, locked.inviteCode)), ['waiting'], 'no roster, clock or router');
  assert.equal((await (await fetch(base + '/health')).json()).rooms, before, 'no router for waiting guest');
  assert.equal((await request(visitor, 'createTransport', { direction: 'recv' })).error, 'not-joined');
  assert.equal((await request(visitor, 'produce')).error, 'not-joined');
  assert.equal((await guest(visitor, locked.inviteCode)).error, 'already-joined');
  const teacher = client(owner);
  const joined = await host(teacher, locked.roomId);
  assert.equal(joined.peers.length, 1);
  assert.equal(joined.waiting.length, 1, 'late host sees pending requests');
  const decision = { id: joined.waiting[0].id, admit: true };
  assert.equal((await request(visitor, 'waiting:decide', decision)).error, 'forbidden');
  const elsewhere = client(owner);
  await host(elsewhere, legacy.roomId);
  assert.equal((await request(elsewhere, 'waiting:decide', decision)).error, 'not-waiting');
  const reason = 'Tạm nghỉ để chuẩn bị tài liệu.';
  let waitingUpdates = 0;
  visitor.on('meeting:state', () => waitingUpdates++);
  assert.equal((await request(visitor, 'meeting:pause', { reason })).error, 'forbidden');
  for (const invalid of [null, 123, 'x'.repeat(241), 'x\ny']) {
    assert.equal((await request(teacher, 'meeting:pause', { reason: invalid })).error, 'invalid-break');
  }
  const paused = await request(teacher, 'meeting:pause', { until: null, reason: `  ${reason}  ` });
  assert.equal(paused.clock.pause.reason, reason);
  assert.equal((await host(client(owner), locked.roomId)).clock.pause.reason, reason);
  assert.ok(!JSON.stringify(await lookup(locked.inviteCode)).includes(reason));
  assert.ok(!JSON.stringify(await api('rooms')).includes(reason));
  const reports = await api('admin/sessions', undefined, await login(adminEmail));
  assert.equal(reports.status, 200);
  assert.ok(!JSON.stringify(reports).includes(reason));
  const result = eventOnce(visitor, 'admission');
  assert.equal((await request(teacher, 'waiting:decide', decision)).ok, true);
  const [admitted] = await result;
  assert.equal(waitingUpdates, 0, 'no clock broadcasts before admission');
  assert.equal(admitted.clock.pause.reason, reason);
  assert.equal((await request(visitor, 'meeting:resume')).error, 'forbidden');
  const resumed = eventOnce(visitor, 'meeting:state');
  assert.equal((await request(teacher, 'meeting:resume')).clock.pause, null);
  assert.equal((await resumed)[0].pause, null);
  assert.equal(admitted.roomName, locked.name);
  assert.ok(admitted.ok && admitted.routerRtpCapabilities && !admitted.canSpeak && !admitted.waiting);
  assert.equal((await request(visitor, 'produce')).error, 'not-authorized');
  assert.equal((await request(teacher, 'waiting:decide', decision)).error, 'not-waiting');
  const denied = client();
  const queued = eventOnce(teacher, 'waiting:add');
  assert.equal((await guest(denied, locked.inviteCode)).waiting, true);
  const [{ id }] = await queued;
  const rejected = eventOnce(denied, 'admission');
  assert.equal((await request(teacher, 'waiting:decide', { id, admit: false })).ok, true);
  assert.equal((await rejected)[0].error, 'rejected');
  assert.equal((await request(denied, 'createTransport', { direction: 'send' })).error, 'not-joined');
  console.log('PASS waiting guest isolation, admission, rejection and scope');

  // Stop admission without revoking the invite or affecting admitted peers.
  const setEntry = (socket, paused, revision) => request(socket, 'entry:set', { paused, revision });
  assert.deepEqual(joined.entry, { paused: false, revision: 0 });
  assert.equal((await setEntry(visitor, true, 0)).error, 'forbidden');
  assert.equal((await setEntry(teacher, 'true', 0)).error, 'invalid-entry');
  teacher.emit('entry:set', { paused: true, revision: 0 }); // No acknowledgement callback.
  assert.deepEqual(await setEntry(teacher, false, 0), { ok: true, entry: joined.entry });
  const waitingGuest = client();
  const queuedAgain = eventOnce(teacher, 'waiting:add');
  assert.equal((await guest(waitingGuest, locked.inviteCode)).waiting, true);
  const [prior] = await queuedAgain;
  const dismissed = eventOnce(waitingGuest, 'admission');
  const otherHost = client(owner);
  assert.deepEqual((await host(otherHost, locked.roomId)).entry, joined.entry);
  const sync = eventOnce(otherHost, 'entry:state');
  assert.equal((await setEntry(teacher, true, 0)).ok, true);
  assert.deepEqual((await sync)[0], { paused: true, revision: 1 });
  assert.equal((await dismissed)[0].error, 'entry-paused');
  assert.equal((await request(teacher, 'waiting:decide', { id: prior.id, admit: true })).error, 'not-waiting');
  let arrivals = 0;
  const arrived = () => arrivals++;
  teacher.on('waiting:add', arrived);
  assert.equal((await guest(client(), locked.inviteCode)).error, 'entry-paused');
  assert.equal((await setEntry(otherHost, false, 0)).error, 'stale-entry');
  const pausedSnapshot = await host(client(owner), locked.roomId);
  assert.deepEqual(pausedSnapshot.entry, { paused: true, revision: 1 });
  assert.deepEqual(pausedSnapshot.waiting, []);
  assert.ok(pausedSnapshot.peers.some(p => p.id === admitted.selfId));
  assert.equal((await setEntry(otherHost, false, 1)).ok, true);
  assert.equal(arrivals, 0);
  teacher.off('waiting:add', arrived);
  console.log('PASS host-only entry pause, waiting cancellation, synchronized hosts, stale decision');

  const cancelled = client();
  const adding = eventOnce(teacher, 'waiting:add');
  await guest(cancelled, locked.inviteCode);
  const [original] = await adding;
  const removing = eventOnce(teacher, 'waiting:remove');
  cancelled.close();
  assert.equal((await removing)[0].id, original.id);
  assert.equal((await request(teacher, 'waiting:decide', { id: original.id, admit: true })).error, 'not-waiting');

  const invalidate = client();
  const watch = eventOnce(teacher, 'waiting:add');
  assert.equal((await guest(invalidate, locked.inviteCode)).waiting, true);
  const [stale] = await watch;
  const removed = eventOnce(teacher, 'waiting:remove');
  const invalidated = eventOnce(invalidate, 'admission');
  const rotated = await manage(locked, 'rotate', { waitingRoom: false });
  assert.equal(rotated.waitingRoom, false, 'host can turn waiting off on the replacement link');
  assert.equal((await removed)[0].id, stale.id);
  assert.equal((await invalidated)[0].error, 'invalid-invite');
  assert.equal((await request(teacher, 'waiting:decide', { ...stale, admit: true })).error, 'not-waiting');
  assert.equal((await guest(client(), rotated.inviteCode)).canSpeak, false);
  const guarded = await api('rooms', { waitingRoom: true });
  const stillWaiting = client();
  const revoked = eventOnce(stillWaiting, 'admission');
  assert.equal((await guest(stillWaiting, guarded.inviteCode)).waiting, true);
  assert.equal((await manage(guarded, 'revoke')).ok, true);
  assert.equal((await revoked)[0].error, 'invalid-invite');
  const short = await api('rooms', { waitingRoom: true, inviteExpiresAt: Date.now() + 500 });
  const timeout = client();
  const expired = eventOnce(timeout, 'admission');
  assert.equal((await guest(timeout, short.inviteCode)).waiting, true);
  assert.equal((await expired)[0].error, 'invalid-invite');
  assert.equal((await request(timeout, 'produce')).error, 'not-joined');
  const pending = client();
  const waiting = eventOnce(teacher, 'waiting:add');
  const privateRoom = await manage(rotated, 'rotate', { waitingRoom: true });
  assert.equal((await guest(pending, privateRoom.inviteCode)).waiting, true);
  await waiting;
  const ended = eventOnce(teacher, 'session:ended');
  assert.equal((await api('auth/logout', {})).status, 200);
  await ended;
  assert.equal((await manage(privateRoom, 'revoke')).status, 401);
  assert.equal((await host(client(owner), privateRoom.roomId)).error, 'unauthorized');
  assert.equal((await request(pending, 'createTransport', { direction: 'recv' })).error, 'not-joined');
  console.log('PASS pending expiration, rotation and host session revocation');

  await stop();
  await start();
  const directRoom = await api('rooms', { waitingRoom: false });
  const directHost = client(owner);
  assert.equal((await host(directHost, directRoom.roomId)).ok, true);
  assert.equal((await setEntry(directHost, true, 0)).ok, true);
  assert.equal((await guest(client(), directRoom.inviteCode)).error, 'entry-paused');
  const newLink = await manage(directRoom, 'rotate', { waitingRoom: false });
  assert.equal((await guest(client(), directRoom.inviteCode)).error, 'invalid-invite');
  await stop();
  await start();
  assert.equal((await guest(client(), newLink.inviteCode)).error, 'entry-paused');
  const returningHost = client(owner);
  assert.deepEqual((await host(returningHost, directRoom.roomId)).entry, { paused: true, revision: 1 });
  assert.equal((await setEntry(returningHost, false, 1)).ok, true);
  assert.equal((await guest(client(), newLink.inviteCode)).ok, true);
  console.log('PASS direct entry pause, persistence across rotation/restart and reopening');

  const malformed = client();
  for (let i = 0; i < 10; i++) assert.equal((await request(malformed, 'join', { role: 'host', displayName: 'Test' })).error, 'unauthorized');
  assert.equal((await request(malformed, 'join', { role: 'host', displayName: 'Test' })).error, 'rate-limited');
  await stop();
  await start();
  const attempts = client();
  for (let i = 0; i < 10; i++) assert.equal((await guest(attempts, 'INVALID')).error, 'invalid-invite');
  assert.equal((await guest(attempts, legacy.inviteCode)).error, 'rate-limited');
  for (let i = 0; i < 10; i++) assert.equal((await lookup('INVALID')).status, 404);
  assert.equal((await lookup(legacy.inviteCode)).status, 429);
  assert.equal((await guest(client(), legacy.inviteCode)).error, 'rate-limited', 'fresh socket shares address budget');
  assert.equal((await host(client(owner), legacy.roomId)).ok, true, 'valid host retains control');
  console.log('PASS join and lookup throttling');
} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
