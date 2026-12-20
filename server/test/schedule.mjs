import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, beforeEach, test } from 'node:test';

const dir = process.env.DATA_DIR = fs.mkdtempSync(join(tmpdir(), 'or-schedule-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { issueSession, revokeSession } = await import('../dist/auth.js');
const { handleApi } = await import('../dist/httpApi.js');
const { runRoomTool } = await import('../dist/agentRooms.js');
const { start, pause } = await import('../dist/sessions.js');
const admin = issueSession('admin@example.test', 'admin');
const host = issueSession('host@example.test', 'host');
const scheduledAt = Date.now() + 3600000;
const plan = { name: 'Họp nhóm', scheduledAt, durationMinutes: 45, description: 'Private\nadmin@example.test',
  audience: 'Khối 10', important: true, publicSchedule: true };
const disk = () => JSON.parse(fs.readFileSync(join(dir, 'openroom.json'), 'utf8'));
let peers;
beforeEach(() => {
  peers = 0;
  Object.assign(store.data.admin, { configured: true, email: 'admin@example.test', allowedDomains: ['example.test'] });
  store.data.rooms = {};
  store.data.meetings = {};
  store.save();
});

async function api(method, url, input, token, duringRead) {
  const req = Readable.from((async function* () {
    duringRead?.();
    if (input !== undefined) yield typeof input === 'string' ? input : JSON.stringify(input);
  })());
  Object.assign(req, { method, url, headers: { host: 'localhost', origin: 'http://localhost', 'x-openroom': '1',
    ...(token ? { cookie: `__Host-openroom=${token}` } : {}) } });
  const res = {
    setHeader(k, v) { if (k.toLowerCase() === 'cache-control') this.cache = v; },
    writeHead(status) { this.status = status; },
    end(text) { this.body = JSON.parse(text); },
  };
  assert.equal(await handleApi(req, res, { getRoom: () => ({ peerCount: peers, close() {} }) }), true);
  assert.equal(res.cache, 'no-store');
  return { status: res.status, body: res.body };
}
const create = (input, token = admin) => api('POST', '/api/rooms', input, token);

test('web create persists normalized fields, defaults to private and binds protected retries', async () => {
  const legacy = await create({}, host);
  assert.equal(legacy.status, 200);
  const row = disk().rooms[legacy.body.inviteCode];
  assert.equal(row.name, 'Room');
  assert.equal(row.publicSchedule, false);
  assert.equal(row.important, false);
  assert.equal(row.audience, '');
  assert.equal(row.durationMinutes, 60);
  const input = { ...plan, audience: ` ${plan.audience} `, e2ee: 'b'.repeat(64) };
  const first = await create(input);
  assert.equal(first.status, 200);
  const saved = disk().rooms[first.body.inviteCode];
  for (const [key, value] of Object.entries(plan)) assert.equal(saved[key], value);
  assert.deepEqual(await create(input), first);
  for (const diff of [{ audience: '' }, { important: false }, { publicSchedule: false }, { durationMinutes: 46 }]) {
    assert.equal((await create({ ...input, ...diff })).status, 409);
  }
  assert.equal(Object.keys(disk().rooms).length, 2);
  const old = await create({ e2ee: 'c'.repeat(64) });
  for (const key of ['durationMinutes', 'audience', 'description', 'important', 'publicSchedule']) {
    delete store.data.rooms[old.body.inviteCode][key];
  }
  assert.deepEqual(await create({ e2ee: 'c'.repeat(64) }), old);
});

test('rejects malformed create, unauthorized publication and invalid field values without writing', async () => {
  for (const input of [null, [], 'bad json', 42]) assert.equal((await create(input)).status, 400);
  assert.deepEqual(await create(plan, host), { status: 403, body: { error: 'forbidden' } });
  for (const [key, values, error] of [
    ['name', [' ', 'a\u0085b', 2], 'invalid-room-name'],
    ['scheduledAt', [undefined, null, '1234', 0, scheduledAt + 0.1, Number.MAX_SAFE_INTEGER], 'invalid-schedule'],
    ['description', [false, null, '\r\n', 'x\u0085', 'x'.repeat(501)], 'invalid-description'],
    ['audience', [null, 1, '\n', 'x\t', 'x'.repeat(161)], 'invalid-audience'],
    ['durationMinutes', [null, 1.1, 0, 1441, '60'], 'invalid-duration'],
    ['important', [1, 'true', null], 'invalid-important'],
    ['publicSchedule', [0, 'false', null], 'invalid-public-schedule'],
    ['inviteExpiresAt', [scheduledAt, scheduledAt - 1], 'invalid-expiry'],
  ]) {
    for (const value of values) {
      assert.deepEqual(await create({ ...plan, [key]: value }), { status: 400, body: { error } }, key);
    }
  }
  assert.deepEqual(disk().rooms, {});
  assert.equal((await create({ ...plan, publicSchedule: false, durationMinutes: 1 }, host)).status, 200);
  assert.equal((await create({ ...plan, durationMinutes: 1440, description: 'x'.repeat(500), audience: 'a'.repeat(160) })).status, 200);
});

const agenda = (from = scheduledAt, to = scheduledAt + 60000) => api('GET', `/api/schedule?from=${from}&to=${to}`);
const event = { name: plan.name, scheduledAt, durationMinutes: 45, audience: plan.audience, important: true };

test('public agenda validates a bounded, unambiguous epoch range', async () => {
  for (const query of ['', 'from=0', 'to=2', 'from=&to=2', 'from=-1&to=1', 'from=0&to=0', 'from=2&to=1',
    'from=1&from=1&to=2', 'from=0&to=1e3', 'from=0&to=2.5', 'from=0&to=NaN', 'from=0&to=1&other=1',
    'from=8640000000000000&to=8640000000000001', `from=0&to=${35 * 86400000 + 1}`]) {
    assert.equal((await api('GET', `/api/schedule?${query}`)).status, 400, query);
  }
  assert.equal((await agenda(0, 35 * 86400000)).status, 200);
});

test('agenda projects only published planned overlaps, including completed meetings, in start order', async () => {
  const past = Date.now() - 7200000;
  const latest = await create({ ...plan, waitingRoom: true, e2ee: 'b'.repeat(64) });
  await create({ ...plan, name: 'Later', scheduledAt: scheduledAt + 60000 });
  await create({ ...plan, name: 'Before', scheduledAt: past - 4500000 });
  const earlier = await create({ ...plan, name: 'Earlier', scheduledAt: past - 1 });
  const room = store.data.rooms[earlier.body.inviteCode];
  room.inviteExpiresAt = past + 60000;
  store.data.meetings[room.roomId].uniqueNames = ['Private participant'];
  await create({ ...plan, name: 'Unpublished', publicSchedule: false });
  const legacy = await create({ name: 'Legacy', scheduledAt });
  const old = store.data.rooms[legacy.body.inviteCode];
  for (const key of ['audience', 'durationMinutes', 'important', 'publicSchedule']) delete old[key];
  const before = Date.now();
  const { status, body } = await agenda(past, scheduledAt + 60000);
  assert.equal(status, 200);
  assert.ok(Number.isSafeInteger(body.now) && body.now >= before && body.now <= Date.now());
  assert.deepEqual(body, { now: body.now, events: [{ ...event, name: 'Earlier', scheduledAt: past - 1 }, event] });
  assert.equal((await api('DELETE', `/api/rooms/${latest.body.roomId}`, undefined, admin)).status, 200);
  assert.deepEqual((await agenda()).body.events, []);
});

test('closed, inconsistent, orphaned and malformed persisted records fail closed', async () => {
  const { roomId, inviteCode } = (await create(plan)).body;
  const room = store.data.rooms[inviteCode];
  const meeting = store.data.meetings[roomId];
  for (const patch of [{ publicSchedule: 'true' }, { important: {} }, { audience: ['x'] }, { name: 1 },
    { scheduledAt: String(scheduledAt) }, { durationMinutes: -1 }, { inviteCode: 'wrong' }]) {
    store.data.rooms[inviteCode] = { ...room, ...patch };
    assert.deepEqual((await agenda()).body.events, []);
  }
  store.data.rooms[inviteCode] = room;
  for (const patch of [{ closedAt: Date.now() }, { roomId: 'other' }, { inviteCode: 'wrong' }, { hostEmail: 'wrong' }]) {
    store.data.meetings[roomId] = { ...meeting, ...patch };
    assert.deepEqual((await agenda()).body.events, []);
  }
  delete store.data.meetings[roomId];
  assert.deepEqual((await agenda()).body.events, []);
});

test('pasted links, room IDs and addresses cannot be published; stored text is checked again at read time', async () => {
  const other = (await create({}, host)).body;
  const { inviteCode } = (await create(plan)).body;
  const room = store.data.rooms[inviteCode];
  for (const key of ['name', 'audience']) {
    for (const text of ['a@example.test', 'https://example.test/path', 'ftp://example.test', 'www.example.test',
      'example.test/path', `/?invite=${other.inviteCode}`, 'INVITE=ABCD', 'openroom://join', 'tel:+15550100', 'zoommtg:join',
      'data:image/png;base64,abc', 'iVBORw0KGgo' + 'Z'.repeat(50), 'Z'.repeat(43) + '=', 'Z'.repeat(43), other.roomId]) {
      const input = { ...plan, [key]: text };
      assert.deepEqual(await create(input), { status: 400, body: { error: 'invalid-public-text' } });
      room[key] = text;
      assert.deepEqual((await agenda()).body.events, []);
    }
    for (const code of [inviteCode, other.inviteCode.toLowerCase()]) {
      room[key] = `Group (${code})`;
      assert.deepEqual((await agenda()).body.events, []);
    }
    room[key] = plan[key];
  }
  assert.deepEqual((await agenda()).body.events, [event]);
  assert.equal((await create({ ...plan, publicSchedule: false, audience: 'private@example.test' })).status, 200);
});

const initialEdit = { ...plan, scheduleRevision: 0 };
const edit = (id, input, token = admin, duringRead) => api('POST', `/api/rooms/${id}/schedule`, input, token, duringRead);

test('public writes reject indexed codes before rotation without disclosing matches to hosts', async () => {
  const other = (await create({}, host)).body;
  const { roomId } = (await create(plan)).body;
  const before = disk();
  const invalid = { status: 400, body: { error: 'invalid-public-text' } };
  for (const key of ['name', 'audience']) {
    const input = { ...plan, [key]: `Group ${other.inviteCode.toLowerCase()}` };
    assert.deepEqual(await create(input, host), { status: 403, body: { error: 'forbidden' } });
    assert.deepEqual(await create(input), invalid);
    assert.deepEqual(await edit(roomId, { ...input, scheduleRevision: 0 }), invalid);
  }
  assert.deepEqual(disk(), before);
  const rotated = await api('POST', `/api/rooms/${other.roomId}/access`,
    { action: 'rotate', inviteCode: other.inviteCode }, host);
  assert.equal(rotated.status, 200);
  assert.ok(!store.data.rooms[other.inviteCode]);
  assert.deepEqual((await agenda()).body.events, [event]);
});

test('only a still-authenticated admin may edit a full existing schedule', async () => {
  const { roomId } = (await create({ scheduledAt }, host)).body;
  const instant = (await create({})).body;
  const previous = disk();
  assert.equal((await edit(roomId, initialEdit, null)).status, 401);
  assert.equal((await edit(roomId, initialEdit, host)).status, 403);
  const temporary = issueSession('admin@example.test', 'admin');
  assert.equal((await edit(roomId, initialEdit, temporary, () => revokeSession(temporary))).status, 401);
  for (const id of [instant.roomId, 'missing']) assert.equal((await edit(id, initialEdit)).status, 404);
  for (const key of Object.keys(initialEdit)) assert.equal((await edit(roomId, { ...initialEdit, [key]: undefined })).status, 400);
  for (const bad of [null, [], '{', { ...initialEdit, hostEmail: 'other@example.test' }, { ...initialEdit, name: 2 },
    { ...initialEdit, name: '' }, { ...initialEdit, scheduledAt: null }, { ...initialEdit, audience: 'bad@example.test' }]) {
    assert.equal((await edit(roomId, bad)).status, 400);
  }
  assert.deepEqual(disk(), previous);
  assert.equal((await edit(roomId, initialEdit)).status, 200);
  assert.deepEqual((await agenda()).body.events, [event]);
  store.data.meetings[roomId].closedAt = Date.now();
  assert.equal((await edit(roomId, initialEdit)).status, 404);
});

test('edits require an explicit, nonnegative safe integer revision, even for a legacy room', async () => {
  const { roomId } = (await create(plan)).body;
  const before = disk();
  for (const scheduleRevision of [undefined, null, false, '0', -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await edit(roomId, { ...plan, scheduleRevision })).status, 400);
  }
  assert.deepEqual(disk(), before);
});

test('a stale admin draft cannot republish a private schedule or undo agent timing changes', async () => {
  const { roomId, inviteCode } = (await create(plan)).body;
  const current = async () => (await api('GET', '/api/rooms', undefined, admin)).body.rooms[0];
  const draft = { ...plan, scheduleRevision: (await current()).scheduleRevision ?? 0 };
  const hide = await edit(roomId, { ...draft, publicSchedule: false });
  assert.equal(hide.status, 200);
  const conflict = { status: 409, body: { error: 'conflict' } };
  assert.deepEqual(await edit(roomId, { ...draft, name: 'Stale' }), conflict);
  assert.deepEqual((await agenda()).body.events, []);
  assert.equal(hide.body.scheduleRevision, 1);
  assert.equal((await current()).scheduleRevision, 1);
  const next = scheduledAt + 60000;
  runRoomTool('rooms_reschedule', { roomId, scheduledAt: new Date(next).toISOString() }, { getRoom: () => undefined });
  assert.deepEqual(await edit(roomId, { ...plan, scheduleRevision: 1 }), conflict);
  assert.equal((await current()).scheduleRevision, 2);
  const saved = disk().rooms[inviteCode];
  assert.equal(saved.scheduledAt, next);
  assert.equal(saved.publicSchedule, false);
  assert.equal(saved.scheduleRevision, 2);
  assert.equal(saved.name, plan.name);
});

test('metadata and unpublish may keep a past start; rescheduling respects expiry, peers, clock and breaks', async () => {
  const past = { ...plan, scheduledAt: Date.now() - 60000 };
  const { roomId, inviteExpiresAt } = (await create(past)).body;
  assert.equal((await edit(roomId, { ...past, scheduleRevision: 0, scheduledAt: past.scheduledAt + 1 })).status, 400);
  assert.equal((await edit(roomId, { ...past, scheduleRevision: 0, scheduledAt: inviteExpiresAt })).status, 400);
  assert.equal((await edit(roomId, { ...past, scheduleRevision: 0, description: 'Updated' })).status, 200);
  const current = { ...past, scheduleRevision: 1 };
  const move = { ...current, scheduledAt };
  const busy = { status: 409, body: { error: 'in-progress' } };
  peers = 1;
  assert.deepEqual(await edit(roomId, move), busy);
  peers = 0;
  start(roomId);
  assert.deepEqual(await edit(roomId, { ...current, durationMinutes: 46 }), busy);
  pause(roomId, null);
  assert.deepEqual(await edit(roomId, move), busy);
  assert.equal((await edit(roomId, { ...current, publicSchedule: false })).status, 200);
  assert.deepEqual((await agenda(past.scheduledAt, scheduledAt)).body.events, []);
});

test('one atomic edit keeps waiting-room identity and persists both names across reload, including legacy rows', async t => {
  const { roomId, inviteCode } = (await create({ name: 'Before', waitingRoom: true, scheduledAt: scheduledAt - 1 })).body;
  const room = store.data.rooms[inviteCode];
  for (const key of ['inviteExpiresAt', 'description', 'audience', 'durationMinutes', 'important', 'publicSchedule']) delete room[key];
  store.save();
  const previous = disk();
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('rename failed'); });
  await assert.rejects(edit(roomId, initialEdit), /rename failed/);
  rename.mock.restore();
  assert.equal(Object.hasOwn(room, 'scheduleRevision'), false);
  assert.deepEqual(disk(), previous);
  assert.deepEqual(JSON.parse(JSON.stringify(store.data)), previous);
  assert.equal(store.data.rooms[inviteCode], room);
  const save = t.mock.method(store, 'save');
  assert.equal((await edit(roomId, initialEdit)).status, 200);
  assert.equal(save.mock.callCount(), 1);
  assert.equal(store.data.rooms[inviteCode], room);
  assert.equal(room.name, plan.name);
  const { store: reloaded } = await import('../dist/store.js?reload-schedule');
  assert.equal(reloaded.data.meetings[roomId].roomName, plan.name);
  assert.deepEqual(reloaded.data.rooms[inviteCode], { ...previous.rooms[inviteCode], ...plan, scheduleRevision: 1 });
});
