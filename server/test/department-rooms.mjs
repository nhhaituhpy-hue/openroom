import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, mock, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'department-rooms-'));
Object.assign(process.env, { DATA_DIR: dir, RECORDINGS_DIR: join(dir,'recordings'),
  SMTP_HOST: '', RESEND_API_KEY: '', DRIVE_CLIENT_SECRET: '', DRIVE_CLIENT_ID: '', DRIVE_SERVICE_ACCOUNT: '' });
const { store } = await import('../dist/store.js');
const { logger } = await import('../dist/logger.js');
const { issueSession } = await import('../dist/auth.js');
const { directory } = await import('../dist/departmentAccounts.js');
const { handleApi } = await import('../dist/httpApi.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const sfu = new SfuManager();
mock.method(logger, 'info', () => {});
after(() => {
  for (const room of sfu.listRooms()) room.close();
  mock.restoreAll();
  rmSync(dir, { recursive: true, force: true });
});
store.commitAdmin({ ...store.data.admin, configured: true, email: 'admin@example.test', allowedDomains: ['example.test'] });
const admin = issueSession(store.data.admin.email, 'admin');
const legacy = issueSession('legacy@example.test', 'host');
const specs = [['owner','host','East'], ['colleague','host','East'], ['lead','manager','East'],
  ['outside','manager','West'], ['pending','host','East']];

async function api(token, url, input, method = input === undefined ? 'GET' : 'POST', headers = {}) {
  const req = input instanceof Readable ? input : Readable.from([JSON.stringify(input ?? {})]);
  Object.assign(req, { method, url, socket: { remoteAddress:'127.0.0.1' }, headers: {
    host:'localhost', origin:'http://localhost', 'x-openroom':'1', cookie:`__Host-openroom=${token}`, ...headers } });
  const res = { setHeader() {}, writeHead(status) { this.status = status; }, end(raw) { this.body = JSON.parse(raw); } };
  assert.equal(await handleApi(req, res, sfu), true, 'route handled');
  return res;
}

async function provision() {
  async function change(action, fields) {
    const res = await api(admin, '/api/admin/directory', { revision:directory().revision, action, ...fields });
    assert.equal(res.status, 200, res.body.error);
    return res.body;
  }
  for (const name of ['East','West']) await change('department', { name });
  for (const [name, role, department] of specs) {
    const departmentId = directory().departments.find(d => d.name === department).id;
    const { activationToken } = await change('account', { name, role, departmentId, email:`${name}@example.test` });
    if (name === 'pending') continue;
    const activated = await api('', '/api/auth/activate', { token:activationToken, password:randomUUID() });
    assert.equal(activated.status, 200, activated.body.error);
  }
  return Object.fromEntries(directory().accounts.map(a => [a.name, a]));
}
const accounts = await provision();
const login = name => issueSession(accounts[name].email, 'host');
const owner = login('owner'), lead = login('lead'), outside = login('outside'), colleague = login('colleague');
const scheduledAt = Date.now() + 3600000;
async function create(token = owner, fields = {}) {
  const res = await api(token, '/api/rooms', { name:'Planning', scheduledAt, ...fields });
  assert.equal(res.status, 200, res.body.error);
  return store.data.rooms[res.body.inviteCode];
}
const list = async token => (await api(token, '/api/rooms')).body.rooms;
const row = async (token, room) => (await list(token)).find(r => r.roomId === room.roomId);

test('creation binds the active identity, not input; legacy rooms stay personal', async () => {
  const forged = { departmentId:accounts.outside.departmentId, ownerId:accounts.outside.id };
  const room = await create(owner, forged);
  assert.equal(room.departmentId, accounts.owner.departmentId);
  assert.equal(room.ownerId, accounts.owner.id);
  assert.equal(room.publicSchedule, false);
  assert.equal((await create(legacy, forged)).departmentId, undefined);
  assert.equal((await api(owner, '/api/rooms', { scheduledAt, publicSchedule:true })).status, 403);
  const mine = await row(owner, room);
  assert.equal(mine.mine, true);
  assert.equal(mine.ownerName, accounts.owner.name);
  assert.equal(mine.scheduleRevision, 0);
  assert.equal((await row(admin, room)).mine, false);
});

const pathFor = (room, suffix = '') => `/api/rooms/${room.roomId}${suffix}`;
const close = (token, room) => api(token, pathFor(room), undefined, 'DELETE');
const rotate = (token, room) => api(token, pathFor(room, '/access'), { action:'rotate', inviteCode:room.inviteCode });
const protectedFields = { e2ee:'a'.repeat(64), waitingRoom:true };
test('only department managers share ordinary room controls and waiting invite details', async () => {
  const room = await create(owner, { waitingRoom:true });
  const protectedRoom = await create(owner, protectedFields);
  const personal = await create(legacy);
  const managed = await row(lead, room);
  assert.ok(managed);
  assert.equal(managed.mine, false);
  assert.equal(managed.ownerName, accounts.owner.name);
  for (const [actor, denied] of [[lead, protectedRoom], [lead, personal], [outside, room], [colleague, room], [legacy, room]]) {
    assert.equal(!!await row(actor, denied), false);
    assert.equal((await close(actor, denied)).status, 403);
    assert.equal((await rotate(actor, denied)).status, 403);
    assert.equal((await api(actor, pathFor(denied, '/invite'), { emails:[] })).status, 403);
  }
  for (const actor of [owner, admin]) assert.ok(await row(actor, protectedRoom));
  const lookup = async (actor, r) => (await api(actor, `/api/invites/${r.inviteCode}`)).body;
  assert.equal((await lookup(lead, protectedRoom)).roomId, undefined);
  assert.equal((await lookup(outside, room)).roomId, undefined);
  assert.equal((await lookup(lead, room)).roomId, room.roomId);
  assert.equal((await api(lead, pathFor(room, '/invite'), { emails:[] })).body.error, 'missing-emails');
  assert.equal((await rotate(lead, room)).status, 200);
  assert.equal((await row(owner, room)).ownerId, accounts.owner.id);
  assert.equal((await close(lead, room)).status, 200);
  assert.equal(!!await row(owner, room), false);
});

const timing = { scheduledAt:scheduledAt + 60000, durationMinutes:30, scheduleRevision:0 };
const schedule = (actor, room, input = timing) => api(actor, pathFor(room, '/schedule'), input);
test('department rescheduling changes only private timing with normal revision and activity guards', async t => {
  const room = await create(owner, { description:'Notes', important:true, audience:'Team' });
  const before = { ...room };
  assert.equal((await schedule(lead, room)).status, 200);
  assert.deepEqual(room, { ...before, ...timing, scheduleRevision:1 });
  assert.equal((await schedule(owner, room)).status, 409);
  const next = { ...timing, durationMinutes:60, scheduleRevision:1 };
  for (const extra of [{ publicSchedule:false }, { publicSchedule:true }, { name:'Change' }, { description:'' },
    { durationMinutes:undefined }, { scheduledAt:room.inviteExpiresAt }, { durationMinutes:0 }]) {
    assert.equal((await schedule(owner, room, { ...next, ...extra })).status, 400);
  }
  for (const actor of [legacy, outside, colleague]) assert.equal((await schedule(actor, room, next)).status, 403);
  const occupied = t.mock.method(sfu, 'getRoom', () => ({ peerCount:1 }));
  assert.equal((await schedule(lead, room, next)).status, 409);
  occupied.mock.restore();
  assert.equal((await schedule(owner, room, next)).status, 200);
  const published = { ...next, scheduleRevision:2, name:'Planning', description:'', audience:'', important:false, publicSchedule:true };
  assert.equal((await schedule(admin, room, published)).status, 200);
  for (const actor of [lead, owner]) assert.equal((await schedule(actor, room, { ...next, scheduleRevision:3 })).status, 403);
  assert.equal((await schedule(legacy, await create(legacy))).status, 403);
});

const assignment = (room, target = accounts.colleague) => ({ revision:directory().revision,
  expectedOwnerId:room.ownerId, ownerId:target.id });
const transfer = (room, input = assignment(room), actor = admin) => api(actor, pathFor(room, '/transfer'), input);
test('only admin can transfer an idle private ordinary room to an active department peer', async t => {
  const room = await create();
  const meeting = store.data.meetings[room.roomId];
  const draft = assignment(room);
  for (const actor of [lead, owner, colleague, outside]) assert.equal((await transfer(room, draft, actor)).status, 403);
  for (const target of [accounts.owner, accounts.pending, accounts.outside, {id:'missing'}]) {
    assert.equal((await transfer(room, assignment(room, target))).body.error, 'invalid-owner');
  }
  for (const denied of [await create(legacy), await create(owner, {e2ee:'b'.repeat(64)})]) {
    assert.equal((await transfer(denied, draft)).status, 403);
  }
  room.publicSchedule = true;
  assert.equal((await transfer(room)).status, 403);
  room.publicSchedule = false;
  const occupied = t.mock.method(sfu, 'getRoom', () => ({ peerCount:1 }));
  assert.equal((await transfer(room)).body.error, 'room-busy');
  occupied.mock.restore();
  const { start, pause, resume, stop } = await import('../dist/sessions.js');
  start(room.roomId);
  assert.equal((await transfer(room)).body.error, 'room-busy');
  pause(room.roomId, null);
  assert.equal((await transfer(room)).body.error, 'room-busy');
  resume(room.roomId);
  stop(room.roomId);
  assert.equal((await transfer(room, { ...draft, expectedOwnerId:accounts.lead.id })).status, 409);
  assert.equal((await transfer(room, { ...draft, revision:draft.revision - 1 })).status, 409);
  assert.equal((await transfer(room, { ...draft, departmentId:'new' })).status, 400);
  const oldMeeting = structuredClone(meeting);
  const oldRoom = { ...room };
  const accountBeforeFailure = store.data.directory.accounts.find(a => a.id === accounts.outside.id);
  assert.ok(accountBeforeFailure);
  const oldDirectory = structuredClone(directory());
  const failure = t.mock.method(store, 'save', () => { throw Error('write failed'); });
  assert.equal((await transfer(room)).status, 503);
  failure.mock.restore();
  assert.deepEqual(store.data.rooms[room.inviteCode], oldRoom);
  assert.deepEqual(store.data.meetings[room.roomId], oldMeeting);
  assert.ok(store.data.directory.accounts.includes(accountBeforeFailure),
    'failed transfer must not invalidate password work for unrelated accounts');
  assert.deepEqual(directory(), oldDirectory);
  const saved = t.mock.method(store, 'save');
  assert.equal((await transfer(room)).status, 200);
  assert.equal(saved.mock.callCount(), 1);
  const { store:reloaded } = await import('../dist/store.js?after-transfer');
  const hostEmail = accounts.colleague.email;
  assert.equal(reloaded.data.rooms[room.inviteCode].ownerId, accounts.colleague.id);
  assert.equal(reloaded.data.rooms[room.inviteCode].hostEmail, hostEmail);
  assert.deepEqual(reloaded.data.meetings[room.roomId], { ...oldMeeting, hostEmail, ownerId:accounts.colleague.id });
  assert.equal(directory().revision, draft.revision + 1);
  assert.equal(directory().audit[0].action, 'transfer');
  const audit = reloaded.data.directory.audit[0];
  assert.equal(audit.target, room.roomId);
  assert.equal(audit.fromOwnerId, accounts.owner.id);
  assert.equal(audit.toOwnerId, accounts.colleague.id);
  assert.equal((await transfer(room, draft)).body.error, 'stale-directory');
  assert.equal(!!await row(owner, room), false);
  assert.equal((await row(colleague, room)).mine, true);
  assert.equal((await row(lead, room)).mine, false);
  assert.equal((await rotate(owner, room)).status, 403);
});

// Exercise real signaling listeners and session watchers; fake just the transport and worker.
async function signaling(t) {
  const { EventEmitter } = await import('node:events');
  const { createServer } = await import('node:http');
  const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
  const io = createSignalingServer(createServer(), sfu);
  sfu.workers.push({ pid:1, async createRouter() {
    return { createAudioLevelObserver:() => new EventEmitter(), createActiveSpeakerObserver:() => new EventEmitter(), close() {} };
  } });
  t.after(async () => {
    for (const room of sfu.listRooms()) room.close();
    await io.close();
  });
  return (token, room, fields = {}) => {
    const socket = Object.assign(new EventEmitter(), {
      id:randomUUID(), connected:true, request:{ headers:{ cookie:`__Host-openroom=${token}` }, socket:{ remoteAddress:'127.0.0.1' } },
      use(fn) { this.middleware = fn; }, join() {}, leave() {}, to:id => io.to(id),
      disconnect() { this.connected = false; this.emit('disconnect'); },
    });
    for (const connect of io.of('/').listeners('connection')) connect(socket);
    const send = (event, data) => new Promise(resolve => socket.middleware([event, data], () => socket.emit(event, data, resolve)));
    const result = send('join', { displayName:'Member', role:'host', roomId:room.roomId, ...fields });
    return { socket, result, send };
  };
}

test('direct host join checks scope before router creation, guest stays a guest, logout removes host immediately', async t => {
  const connect = await signaling(t);
  const room = await create();
  const protectedRoom = await create(owner, { e2ee:'c'.repeat(64) });
  for (const [actor, denied] of [[colleague, room], [outside, room], [lead, protectedRoom]]) {
    const attempt = connect(actor, denied, { e2ee:denied.e2ee });
    assert.equal((await attempt.result).error, 'forbidden');
    assert.equal(sfu.getRoom(denied.roomId), undefined);
    attempt.socket.disconnect();
  }
  const token = login('lead');
  const host = connect(token, room);
  assert.equal((await host.result).role, 'host');
  const guest = connect(lead, room, { role:'guest', inviteCode:room.inviteCode });
  assert.equal((await guest.result).role, 'guest');
  assert.equal((await guest.send('entry:set', { paused:true, revision:0 })).error, 'forbidden');
  assert.equal((await host.send('entry:set', { paused:true, revision:0 })).ok, true);
  assert.equal((await api(token, '/api/auth/logout', {})).status, 200);
  assert.equal(host.socket.connected, false);
  assert.equal(sfu.getRoom(room.roomId).peerCount, 1);
  guest.socket.disconnect();
});

test('a guest already waiting can be admitted by the new owner after transfer', async t => {
  const connect = await signaling(t);
  const room = await create(owner, { waitingRoom:true });
  const guest = connect('', room, { role:'guest', inviteCode:room.inviteCode });
  t.after(() => guest.socket.disconnect());
  assert.equal((await guest.result).waiting, true);
  assert.equal((await transfer(room)).status, 200);
  const host = connect(colleague, room);
  t.after(() => host.socket.disconnect());
  const { waiting } = await host.result;
  assert.equal(waiting.length, 1);
  const admission = new Promise(resolve => guest.socket.once('admission', resolve));
  assert.equal((await host.send('waiting:decide', { id:waiting[0].id, admit:true })).ok, true);
  const result = await admission;
  assert.equal(result.role, 'guest', result.error);
});

test('a transfer during an awaited router invalidates the old owner before adding a peer', async t => {
  const connect = await signaling(t);
  const room = await create();
  const { promise, resolve } = Promise.withResolvers();
  const original = sfu.getOrCreateRoom.bind(sfu);
  t.mock.method(sfu, 'getOrCreateRoom', async id => { await promise; return original(id); });
  const oldHost = connect(owner, room);
  assert.equal((await transfer(room)).status, 200);
  resolve();
  assert.equal((await oldHost.result).error, 'forbidden');
  assert.equal(sfu.getRoom(room.roomId).peerCount, 0);
  oldHost.socket.disconnect();
  const newHost = connect(colleague, room);
  assert.equal((await newHost.result).role, 'host');
  newHost.socket.disconnect();
});

function upload(actor, room, stream = Readable.from(['media'])) {
  const part = { roomId:room.roomId, section:randomUUID(), part:1, startedAt:Date.now(), durationMs:3000 };
  return api(actor, '/api/recordings', stream, 'POST', { 'x-openroom-part':JSON.stringify(part) });
}

test('only the manager session recording at close may finish its part, even after a history purge', async t => {
  const connect = await signaling(t);
  for (const purge of [false, true]) {
    const room = await create();
    const token = login('lead');
    const host = connect(token, room);
    assert.equal((await host.result).role, 'host');
    assert.equal((await host.send('recording:set', { active:true })).ok, true);
    if (purge) assert.equal((await api(admin, '/api/admin/privacy', undefined, 'DELETE')).status, 200);
    assert.equal((await close(owner, room)).status, 200);
    host.socket.disconnect();
    assert.equal((await upload(lead, room)).status, 403); // same account, another login
    assert.equal((await upload(outside, room)).status, 403);
    const saved = await upload(token, room);
    assert.equal(saved.status, 200);
    assert.equal(store.data.recordings[saved.body.id].roomName, room.name);
    assert.equal((await upload(token, room)).status, 403, 'no new recording section after close');
    if (purge) assert.equal(store.data.meetings[room.roomId], undefined);
  }
});

test('stopped, paused and departed recorders leave no manager grant on close or handover', async t => {
  const connect = await signaling(t);
  for (const action of ['stop', 'pause', 'leave']) {
    const room = await create();
    const host = connect(lead, room);
    assert.equal((await host.result).role, 'host');
    assert.equal((await host.send('recording:set', { active:true })).ok, true);
    if (action === 'stop') assert.equal((await host.send('recording:set', { active:false })).ok, true);
    if (action === 'pause') assert.equal((await host.send('meeting:pause', {})).ok, true);
    if (action === 'leave') {
      host.socket.disconnect();
      assert.equal((await transfer(room)).status, 200);
      assert.equal((await close(colleague, room)).status, 200);
    } else {
      assert.equal((await close(owner, room)).status, 200);
      host.socket.disconnect();
    }
    assert.equal((await upload(lead, room)).status, 403, action);
  }
});

test('a recording tail requires the original login, current manager role and unexpired grace', async t => {
  const connect = await signaling(t);
  const room = await create();
  const actor = login('lead');
  const host = connect(actor, room);
  assert.equal((await host.result).role, 'host');
  assert.equal((await host.send('recording:set', { active:true })).ok, true);
  assert.equal((await close(owner, room)).status, 200);
  host.socket.disconnect();
  const member = store.data.directory.accounts.find(a => a.id === accounts.lead.id);
  member.role = 'host';
  try { assert.equal((await upload(actor, room)).status, 403); }
  finally { member.role = 'manager'; }
  const later = Date.now() + 6 * 60_000;
  const clock = t.mock.method(Date, 'now', () => later);
  assert.equal((await upload(actor, room)).status, 403);
  clock.mock.restore();
  assert.equal((await api(actor, '/api/auth/logout', {})).status, 200);
  assert.equal((await upload(actor, room)).status, 401);
  assert.equal((await upload(login('lead'), room)).status, 403);
});

test('live manager may upload scoped parts, not read recordings, reports, AI, or other rooms', async () => {
  const room = await create();
  const uploaded = await upload(lead, room);
  assert.equal(uploaded.status, 200);
  const id = uploaded.body.id;
  for (const url of ['/api/recordings', `/api/recordings/${id}`, `/api/recordings/${id}/drive`,
    '/api/admin/sessions', `/api/admin/summaries/${id}`, '/api/admin/ai']) {
    assert.equal((await api(lead, url)).status, 401);
  }
  for (const actor of [colleague, outside]) assert.equal((await upload(actor, room)).status, 403);
  assert.equal((await upload(lead, await create(legacy))).status, 403);
  assert.equal((await upload(lead, await create(owner, { e2ee:'d'.repeat(64) }))).status, 403);
  assert.equal((await api(lead, '/api/recordings', Readable.from(['media']), 'POST')).status, 403);
  const original = structuredClone(store.data.recordings[id]);
  assert.equal((await transfer(room)).status, 200);
  assert.deepEqual(store.data.recordings[id], original);
  assert.equal((await upload(owner, room)).status, 403);
  assert.equal((await upload(colleague, room)).status, 200);
  assert.equal((await api(colleague, `/api/recordings/${id}`)).status, 401);
});

test('transfer during upload discards the former owner’s bytes before storage or export', async () => {
  const room = await create();
  const count = Object.keys(store.data.recordings).length;
  const stream = Readable.from((async function* () {
    yield 'start';
    assert.equal((await transfer(room)).status, 200);
    yield 'end';
  })());
  assert.equal((await upload(owner, room, stream)).status, 403);
  assert.equal(Object.keys(store.data.recordings).length, count);
  const { readdirSync } = await import('node:fs');
  assert.equal(readdirSync(process.env.RECORDINGS_DIR).length, count);
});

test('agent tools never inherit department authority, even when historical email matches admin', async () => {
  const { runRoomTool } = await import('../dist/agentRooms.js');
  const room = await create();
  assert.throws(() => runRoomTool('rooms_get', { roomId:room.roomId }, sfu), /not-found/);
  const meeting = store.data.meetings[room.roomId];
  const original = room.hostEmail;
  try {
    room.hostEmail = meeting.hostEmail = store.data.admin.email;
    for (const tool of ['rooms_get', 'invites_get', 'rooms_reschedule', 'rooms_cancel']) {
      assert.throws(() => runRoomTool(tool, { roomId:room.roomId }, sfu), /not-found/);
    }
    assert.equal(runRoomTool('rooms_list', {}, sfu).rooms.some(r => r.roomId === room.roomId), false);
  } finally {
    room.hostEmail = meeting.hostEmail = original;
  }
});

test('a lost room grant cannot be used for further privileged socket events', async t => {
  const connect = await signaling(t);
  const room = await create();
  const host = connect(lead, room);
  assert.equal((await host.result).role, 'host');
  // Independently of cookie revocation, a stale room binding must fail closed.
  const previous = room.departmentId;
  room.departmentId = accounts.outside.departmentId;
  try {
    void host.send('entry:set', { paused:true, revision:0 });
    assert.equal(room.entry, undefined);
    assert.equal(host.socket.connected, false);
  } finally {
    room.departmentId = previous;
    if (host.socket.connected) host.socket.disconnect();
  }
});

test('managed identities cannot claim historical personal recordings by matching the email', async () => {
  const { createMeeting, closeMeeting } = await import('../dist/sessions.js');
  const old = { roomId:'1234123412341234' };
  createMeeting(old.roomId, 'old', 'Historical', accounts.owner.email);
  closeMeeting(old.roomId);
  assert.equal((await upload(owner, old)).status, 403);
  const room = await create();
  assert.equal((await close(owner, room)).status, 200);
  assert.equal((await upload(owner, room)).status, 200);
  assert.equal((await upload(lead, room)).status, 403);
});

test('managed accounts cannot claim a legacy room by matching its mailbox alone', async () => {
  const room = await create(legacy);
  const meeting = store.data.meetings[room.roomId];
  const original = room.hostEmail;
  try {
    room.hostEmail = meeting.hostEmail = accounts.owner.email;
    assert.equal(!!await row(owner, room), false);
    assert.equal((await rotate(owner, room)).status, 403);
  } finally {
    room.hostEmail = meeting.hostEmail = original;
  }
});

test('re-check authority when the invite request body completes after transfer', async () => {
  const room = await create();
  const stream = Readable.from((async function* () {
    yield '{';
    assert.equal((await transfer(room)).status, 200);
    yield '"emails":[]}';
  })());
  assert.equal((await api(owner, pathFor(room, '/invite'), stream)).status, 403);
});
