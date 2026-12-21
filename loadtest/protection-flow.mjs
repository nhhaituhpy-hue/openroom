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
const port = '31667';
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
      RTC_MIN_PORT: '28100', RTC_MAX_PORT: '28140', MEDIA_WORKERS: '1', LOG_OTP: '1' },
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
  // Only administrators can change verification or read aggregate statistics.
  const endpoint = 'admin/protection';
  assert.equal((await api(endpoint, undefined, null)).status, 401);
  assert.equal((await api(endpoint)).status, 401);
  const operator = await login(adminEmail);
  const put = async (body, cookie = operator, origin = base) => {
    const response = await fetch(`${base}/api/${endpoint}`, {
      method: 'PUT', body: JSON.stringify(body),
      headers: { origin, 'x-openroom': '1', 'content-type': 'application/json', cookie },
    });
    return { ...await response.json(), status: response.status };
  };
  const initial = await api(endpoint, undefined, operator);
  assert.equal(initial.status, 200);
  assert.equal(initial.settings.mode, 'auto');
  const { hasSecret, ...settings } = initial.settings;
  assert.equal(hasSecret, false);
  assert.equal((await put(settings, owner)).status, 401);
  assert.equal((await put(settings, operator, 'https://example.invalid')).status, 403);
  assert.equal((await put({ ...settings, burst: 0 })).status, 400);
  assert.equal((await put({ ...settings, provider: 'turnstile' })).status, 400);
  const next = await put({ ...settings, mode: 'always' });
  assert.equal(next.status, 200);
  assert.equal((await put(settings)).status, 409);
  assert.equal(Object.hasOwn(next.settings, 'secret'), false);
  const testRoom = await api('rooms', { waitingRoom: true });
  const moderator = client(owner);
  assert.ok((await host(moderator, testRoom.roomId)).ok);
  let arrivals = 0;
  moderator.on('waiting:add', () => arrivals++);
  const applicant = client();
  const prompt = await guest(applicant, testRoom.inviteCode);
  assert.equal(prompt.error, 'captcha-required');
  assert.equal(prompt.captcha.provider, 'altcha');
  assert.equal((await request(applicant, 'createTransport', { direction: 'recv' })).error, 'not-joined');
  const attempt = { displayName: 'Guest', inviteCode: testRoom.inviteCode, captchaId: prompt.captcha.id, captchaToken: 'invalid' };
  assert.equal((await request(applicant, 'join', attempt)).error, 'captcha-failed');
  assert.equal(arrivals, 0);
  const stats = (await api(endpoint, undefined, operator)).stats;
  assert.ok(stats.challenged >= 1 && stats.failed >= 1 && stats.verified === 0);
  assert.equal((await request(moderator, 'entry:set', { paused: true, revision: 0 })).ok, true);
  assert.equal((await guest(client(), testRoom.inviteCode)).error, 'entry-paused');
  assert.equal((await request(moderator, 'entry:set', { paused: false, revision: 1 })).ok, true);
  const stale = client();
  const challenge = (await guest(stale, testRoom.inviteCode)).captcha;
  assert.ok(challenge?.id);
  assert.ok((await request(moderator, 'entry:set', { paused: true, revision: 2 })).ok);
  assert.ok((await request(moderator, 'entry:set', { paused: false, revision: 3 })).ok);
  const beforeProof = (await api(endpoint, undefined, operator)).stats;
  const original = { ...attempt, captchaId: challenge.id };
  assert.equal((await request(stale, 'join', original)).error, 'captcha-failed');
  const afterProof = (await api(endpoint, undefined, operator)).stats;
  assert.equal(afterProof.verified, beforeProof.verified);
  assert.equal(afterProof.failed, beforeProof.failed, 'stale proof rejected before calling the verifier');
  assert.equal(arrivals, 0);
  const direct = await api('rooms', { waitingRoom: false });
  assert.equal((await guest(client(), direct.inviteCode)).error, 'captcha-required');
  const auto = await put({ ...settings, revision: next.settings.revision, burst: 3 });
  assert.equal(auto.status, 200);
  const group = await api('rooms', { waitingRoom: true });
  assert.equal((await guest(client(), group.inviteCode)).waiting, true);
  assert.equal((await guest(client(), group.inviteCode)).waiting, true);
  let challenged = false;
  for (let i = 0; i < 2; i++) {
    const answer = await guest(client(), group.inviteCode);
    if (answer.error === 'captcha-required') { challenged = true; break; }
  }
  assert.ok(challenged, 'auto verification after a burst');
  const guardRoom = await api('rooms', { waitingRoom: true });
  const guardHost = client(owner), cohost = client(owner);
  const snapshot = await host(guardHost, guardRoom.roomId);
  const startShield = snapshot.protection;
  assert.equal(startShield.allowed, true);
  assert.equal(startShield.active, false);
  await host(cohost, guardRoom.roomId);
  const sync = eventOnce(cohost, 'protection:state');
  const set = (active, revision) => request(guardHost, 'protection:set', { active, revision });
  const result = await set(true, startShield.revision);
  assert.equal(result.ok, true);
  assert.deepEqual((await sync)[0], result.protection);
  assert.equal((await set(false, startShield.revision)).ok, false);
  assert.equal((await request(applicant, 'protection:set', { active: false, revision: 1 })).error, 'forbidden');
  assert.equal((await guest(client(), guardRoom.inviteCode)).error, 'captcha-required');
  const previous = result.protection.revision;
  assert.equal((await set(false, previous)).ok, true);
  const unmetered = await put({ ...settings, enabled: false, mode: 'auto', burst: 3, revision: auto.settings.revision });
  assert.equal(unmetered.status, 200);
  const unmeteredRoom = await api('rooms', { waitingRoom: true });
  for (let i = 0; i < 2; i++) assert.equal((await guest(client(), unmeteredRoom.inviteCode)).waiting, true);
  assert.equal((await guest(client(), unmeteredRoom.inviteCode)).error, 'captcha-required');
  const disabled = eventOnce(guardHost, 'protection:state');
  const off = await put({ ...settings, mode: 'off', revision: unmetered.settings.revision });
  const [disabledState] = await disabled;
  assert.equal(disabledState.allowed, false);
  assert.equal((await set(true, disabledState.revision)).ok, false);
  console.log('PASS host override, stale revision, admin policy and synchronized state');
  assert.equal(off.status, 200);
  assert.equal((await guest(client(), direct.inviteCode)).ok, true);
  console.log('PASS private protection API, stale settings, CAPTCHA before admission, pause priority, adaptive and off');

} finally {
  await stop();
  rmSync(dir, { recursive: true, force: true });
}
