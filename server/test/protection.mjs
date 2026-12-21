import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-protection-'));
delete process.env.TRUST_INVITE_PROXY;
const { allowInvite } = await import('../dist/joinLimit.js');
const request = (remoteAddress = '127.0.0.1') => ({ socket: { remoteAddress }, headers: {} });

test('shared lookup + join budgets retain 10/20/1200 and cap total work across sources', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const source = request(), socket = {};
  for (let i = 0; i < 10; i++) assert.ok(allowInvite(source, false, socket));
  assert.equal(allowInvite(source, true, socket), false);
  source.headers['x-forwarded-for'] = '192.0.2.1';
  for (let i = 0; i < 10; i++) assert.ok(allowInvite(source, false));
  assert.equal(allowInvite(source, true, {}), false);
  process.env.TRUST_INVITE_PROXY = '1';
  try {
    for (let i = 0; i < 1200; i++) assert.ok(allowInvite(source, true));
    source.headers['x-forwarded-for'] = '192.0.2.2, 192.0.2.1';
    assert.equal(allowInvite(source, true), false);
  } finally { delete process.env.TRUST_INVITE_PROXY; }
  t.mock.timers.tick(60000);
  for (let i = 0; i < 12000; i++) assert.ok(allowInvite(request(`192.0.2.${i % 12}`), true));
  assert.equal(allowInvite(request('192.0.2.88'), true), false);
  t.mock.timers.tick(60000);
  assert.ok(allowInvite(source, true));
});

const protection = await import('../dist/protection.js');
const { defaults, configureLimits, protectionStats } = protection;
const guestSession = '0123456789abcdef'.repeat(2);

test('burst persists after an initial wave; absolute sliding minute survives updates', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 300000 });
  assert.deepEqual(defaults, { enabled: true, burst: 20, roomLimit: 120, retrySeconds: 2 });
  configureLimits({ ...defaults, burst: 2, roomLimit: 4 });
  t.after(() => configureLimits(defaults));
  const before = protectionStats();
  const attempt = () => protection.guestRisk('wave', undefined);
  assert.equal(attempt().suspicious, false);
  t.mock.timers.tick(9000);
  assert.equal(attempt().suspicious, true);
  t.mock.timers.tick(11000);
  assert.equal(attempt().suspicious, true);
  t.mock.timers.tick(39000);
  assert.equal(attempt().suspicious, false);
  configureLimits({ ...defaults, burst: 3, roomLimit: 4 });
  assert.equal(attempt().allowed, false);
  t.mock.timers.tick(1000);
  assert.ok(attempt().allowed);
  assert.equal(attempt().allowed, false, 'not a new fixed window');
  assert.ok(protection.guestRisk('other', undefined).allowed);
  configureLimits({ ...defaults, enabled: false, roomLimit: 1 });
  assert.deepEqual(attempt(), { allowed: true, suspicious: false });
  assert.deepEqual(protectionStats(), { ...before, blocked: before.blocked + 2, suspicious: before.suspicious + 2 });
});

const { store } = await import('../dist/store.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
const { createMeeting } = await import('../dist/sessions.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { issueSession } = await import('../dist/auth.js');
const sfu = new SfuManager();
sfu.workers.push({ async createRouter() {
  return { createAudioLevelObserver: () => new EventEmitter(), createActiveSpeakerObserver: () => new EventEmitter(), close() {} };
} });
const http = createServer();
const io = createSignalingServer(http, sfu);
after(async () => {
  for (const room of sfu.listRooms()) room.close();
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const hostEmail = 'owner@example.test';
Object.assign(store.data.admin, { configured: true, email: hostEmail });
let serial = 0;
function connect(t, cookie = '') {
  const socket = Object.assign(new EventEmitter(), {
    id: `fixture${++serial}`, connected: true, request: request(), use() {}, join() {}, leave() {},
    disconnect() { if (this.connected) { this.connected = false; this.emit('disconnect'); } },
    to: id => io.to(id),
  });
  socket.request.headers.cookie = cookie;
  socket.request.headers.host = 'localhost';
  for (const listener of io.of('/').listeners('connection')) listener(socket);
  t.after(() => socket.disconnect());
  return socket;
}
function fixture(roomId, waitingRoom = true) {
  const inviteCode = roomId.toUpperCase();
  store.data.rooms[inviteCode] = { roomId, inviteCode, name: roomId, hostEmail, waitingRoom, createdAt: Date.now() };
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  return { displayName: 'Visitor', inviteCode, guestSession };
}
const send = (socket, data) => new Promise(resolve => socket.emit('join', data, resolve));

test('only acknowledged attempts can enter the lobby; hard cap precedes enqueue, hosts exempt', async t => {
  const data = fixture('lobby');
  configureLimits({ ...defaults, roomLimit: 1 });
  t.after(() => configureLimits(defaults));
  const first = connect(t);
  first.emit('join', data);
  assert.deepEqual(await send(first, data), { waiting: true });
  assert.deepEqual(await send(connect(t), { ...data, guestSession: 'a'.repeat(32), captchaId: 'fake', captchaToken: 'fake' }), { error: 'rate-limited' });
  const host = connect(t, `__Host-openroom=${issueSession(hostEmail, 'admin')}`);
  const result = await send(host, { role: 'host', roomId: 'lobby', displayName: 'Host' });
  assert.equal(result.waiting.length, 1);
  assert.equal(result.role, 'host');
});

test('cancelled requests back off across fresh sockets, not other sessions or successful re-entry', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61000 });
  const data = fixture('retry');
  // Isolate backoff accounting from the independent adaptive verification layer.
  const settings = await import('../dist/protectionSettings.js');
  const { hasSecret, ...previous } = settings.publicProtection();
  settings.saveProtection({ ...previous, mode: 'off' });
  t.after(() => settings.saveProtection({ ...previous, revision: settings.readProtection().revision }));
  const cancel = async () => {
    const socket = connect(t);
    assert.deepEqual(await send(socket, data), { waiting: true });
    socket.disconnect();
  };
  await cancel();
  await cancel();
  assert.deepEqual(await send(connect(t), data), { error: 'rate-limited' });
  assert.deepEqual(await send(connect(t), { ...data, guestSession: 'b'.repeat(32) }), { waiting: true });
  t.mock.timers.tick(2000);
  await cancel();
  t.mock.timers.tick(2000);
  assert.deepEqual(await send(connect(t), data), { error: 'rate-limited' });
  t.mock.timers.tick(2000);
  store.data.rooms[data.inviteCode].waitingRoom = false;
  for (let i = 0; i < 3; i++) {
    const socket = connect(t);
    assert.ok((await send(socket, data)).ok);
    socket.disconnect();
  }
});

test('only first polling and websocket handshakes count, not subsequent sid traffic', async () => {
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = `127.0.0.1:${http.address().port}/socket.io/?EIO=4&transport=`;
  const before = protectionStats().handshakes;
  const polling = `http://${url}polling`;
  const ended = () => new Promise(resolve => io.engine.once('connection', conn => conn.once('close', resolve)));
  const pollingEnded = ended();
  const open = await fetch(polling);
  const { sid } = JSON.parse((await open.text()).slice(1));
  const close = await fetch(`${polling}&sid=${sid}`, { method: 'POST', body: '1' });
  assert.equal(close.status, 200);
  await pollingEnded;
  const websocketEnded = ended();
  const ws = new WebSocket(`ws://${url}websocket`);
  await new Promise((resolve, reject) => { ws.onmessage = resolve; ws.onerror = reject; });
  await new Promise(resolve => { ws.onclose = resolve; ws.close(); });
  await websocketEnded;
  assert.equal(io.engine.clientsCount, 0);
  assert.equal(protectionStats().handshakes - before, 2);
});

test('idle deadline does not extend on leave; waiting and admitted sockets are exempt until departure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const idle = connect(t), waiting = connect(t), joined = connect(t);
  assert.ok((await send(waiting, fixture('waiting'))).waiting);
  assert.ok((await send(joined, fixture('joined', false))).ok);
  t.mock.timers.tick(60000);
  idle.emit('leave');
  t.mock.timers.tick(30000);
  assert.equal(idle.connected, false);
  assert.equal(waiting.connected, true);
  assert.equal(joined.connected, true);
  waiting.emit('leave');
  joined.emit('leave');
  t.mock.timers.tick(90000);
  assert.equal(waiting.connected, false);
  assert.equal(joined.connected, false);
});

test('in-memory handshakes and unjoined slots bound both one NAT and the entire process', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 180000 });
  const slots = [];
  const claim = source => {
    const release = protection.reserveUnjoined(source, false);
    assert.equal(typeof release, 'function');
    slots.push(release);
  };
  for (let i = 0; i < 512; i++) claim('shared');
  assert.equal(protection.reserveUnjoined('shared', false), undefined);
  for (let i = 0; i < 1536; i++) claim(`source${i % 3}`);
  assert.equal(protection.reserveUnjoined('fresh', false), undefined);
  const host = protection.reserveUnjoined('shared', true);
  assert.ok(host);
  host();
  for (const release of slots) { release(); release(); }
  claim('shared');
  slots.at(-1)();
  for (let i = 0; i < 1200; i++) assert.ok(protection.allowHandshake('shared', false));
  assert.equal(protection.allowHandshake('shared', false), false);
  for (let i = 0; i < 4800; i++) assert.ok(protection.allowHandshake(`other${i % 4}`, false));
  assert.equal(protection.allowHandshake('fresh', false), false);
  assert.ok(protection.allowHandshake('shared', true));
  t.mock.timers.tick(60_000);
  assert.ok(protection.allowHandshake('shared', false));
});

test('edge limits only guest pages, invite lookup and initial signaling; no sid or media metering', () => {
  const conf = readFileSync(new URL('../../client/nginx.conf', import.meta.url), 'utf8');
  assert.match(conf, /limit_req_status 429;/);
  assert.match(conf, /map \$arg_sid \$handshake_source\s*{\s*default "";\s*"" \$binary_remote_addr;/);
  assert.match(conf, /map \$arg_sid \$handshake_total\s*{\s*default "";\s*"" \$server_name;/);
  for (const [route, zone] of [['= /', 'pages'], ['= /index.html', 'pages'], ['/api/invites/', 'invites'], ['/socket.io/', 'handshakes']]) {
    const body = conf.split(`location ${route} {`)[1]?.split('}')[0] ?? '';
    for (const key of ['source', 'total']) assert.ok(body.includes(`limit_req zone=${zone}_${key} `), `${route} ${key}`);
  }
  assert.equal(conf.match(/limit_req zone=/g).length, 8);
  assert.ok(conf.includes('access_log off;'));
});

test('a server-held challenge can resume its charged attempt once on that socket only', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 240000 });
  const socket = {}, key = protection.retryKey('proof', guestSession);
  const risk = { allowed: true, suspicious: true };
  const take = (s = socket, code = 'CODE', revision = 2, session = key) =>
    protection.takeProofAttempt(s, code, revision, session, 'challenge');
  assert.equal(take(), undefined);
  const hold = () => protection.holdProofAttempt(socket, 'CODE', 2, key, 'challenge', risk);
  hold();
  assert.equal(take({}), undefined);
  assert.deepEqual(take(), risk);
  assert.equal(take(), undefined);
  hold();
  assert.equal(take(socket, 'OTHER'), undefined);
  hold();
  assert.equal(take(socket, 'CODE', 3), undefined);
  hold();
  assert.equal(take(socket, 'CODE', 2, 'other'), undefined);
  hold();
  t.mock.timers.tick(90_000);
  assert.equal(take(), undefined);
});

test('bad invite retries slow down across sockets; malformed hints never create a shared penalty', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 360000 });
  const invalid = { displayName: 'Visitor', inviteCode: 'INVALID', guestSession };
  for (let i = 0; i < 2; i++) assert.equal((await send(connect(t), invalid)).error, 'invalid-invite');
  assert.equal((await send(connect(t), invalid)).error, 'rate-limited');
  for (const id of [undefined, null, 'short', guestSession.toUpperCase(), [guestSession]]) {
    assert.equal(protection.retryKey('invalid', id), undefined);
    assert.equal((await send(connect(t), { ...invalid, guestSession: id })).error, 'invalid-invite');
  }
  t.mock.timers.tick(2000);
  assert.equal((await send(connect(t), invalid)).error, 'invalid-invite');
});

test('same-socket proof continuation never charges the room or socket a second time', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 480000 });
  configureLimits({ ...defaults, roomLimit: 1, burst: 1 });
  t.after(() => configureLimits(defaults));
  const data = fixture('credit');
  const socket = connect(t);
  const key = protection.retryKey('credit', guestSession);
  for (let i = 0; i < 10; i++) assert.ok(allowInvite(socket.request, true, socket));
  const risk = protection.guestRisk('credit', key);
  assert.ok(risk.suspicious);
  protection.holdProofAttempt(socket, data.inviteCode, 0, key, 'proof', risk);
  const proof = { ...data, captchaId: 'proof', captchaToken: 'fixture' };
  assert.deepEqual(await send(connect(t), proof), { error: 'rate-limited' });
  assert.deepEqual(await send(socket, proof), { error: 'captcha-failed' });
  socket.emit('leave');
  await Promise.resolve();
  assert.deepEqual(await send(socket, proof), { error: 'rate-limited' });
});
