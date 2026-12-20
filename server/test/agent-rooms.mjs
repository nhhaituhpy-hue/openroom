import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

const dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-agent-rooms-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { runRoomTool } = await import('../dist/agentRooms.js');
const { createMeeting, logMeetingEvent, touchMeetingPeak, pause } = await import('../dist/sessions.js');
const { freshCode, activeInvite, inviteEvents } = await import('../dist/invites.js');
const { generateRoomId } = await import('../dist/auth.js');

const email = 'admin@example.test';
const disk = () => JSON.parse(readFileSync(join(dir, 'openroom.json'), 'utf8'));
const live = new Map();
const run = (tool, args = {}) => runRoomTool(tool, args, { getRoom: id => live.get(id) });
const future = minutes => new Date(Date.now() + minutes * 60_000).toISOString();
const create = args => run('rooms_create', { name: 'Class', ...args });

beforeEach(() => {
  live.clear();
  Object.assign(store.data.admin, { configured: true, email });
  store.data.rooms = {};
  store.data.meetings = {};
  store.save();
});

test('creation saves both indexes at once and returns only room fields', t => {
  const save = t.mock.method(store, 'save');
  const result = create({ name: '  Class  ' });
  assert.equal(save.mock.callCount(), 1);
  const { roomId } = result;
  assert.deepEqual(result, {
    roomId, name: 'Class', scheduledAt: null, durationMinutes: 60, waitingRoom: true,
    status: 'idle', peers: 0, joins: 0, peakPeers: 0,
  });
  const { rooms, meetings } = disk();
  const room = rooms[meetings[roomId].inviteCode];
  assert.ok(room.roomId === roomId && room.hostEmail === email && !room.e2ee);
  assert.equal(room.durationMinutes, 60);
  assert.equal(room.waitingRoom, true);
  assert.ok(room.inviteExpiresAt > Date.now());
});

test('scheduling uses absolute instants, strict future dates and the existing expiry policy', () => {
  const start = `${new Date().getUTCFullYear() + 2}-01-10T14:00:00+07:00`;
  const result = create({ scheduledAt: start, waitingRoom: false, durationMinutes: 1440 });
  assert.equal(result.scheduledAt, new Date(start).toISOString());
  assert.equal(result.status, 'scheduled');
  assert.equal(result.waitingRoom, false);
  assert.equal(result.durationMinutes, 1440);
  assert.equal(Object.values(disk().rooms)[0].inviteExpiresAt, Date.parse(start) + 7 * 86400000);
  for (const args of [
    { name: '  ' }, { name: 'x'.repeat(121) }, { name: 'x\ny' }, { name: 'x\u0085' },
    { durationMinutes: 0 }, { durationMinutes: 1441 }, { durationMinutes: 1.5 }, { waitingRoom: 1 },
    { scheduledAt: future(-10) }, { scheduledAt: start.slice(0, -6) }, { scheduledAt: '2099-02-30T14:00:00Z' },
  ]) assert.throws(() => create(args), { message: 'invalid-input' });
  for (const inviteExpiresAt of [start, future(10), future(-10), 'bad']) {
    assert.throws(() => create({ scheduledAt: start, inviteExpiresAt }), { message: 'invalid-expiry' });
  }
  assert.equal(Object.keys(store.data.rooms).length, 1);
});

// Web/legacy rows have no duration. Older links also have no deadline or waiting policy.
function webRoom(fields = {}) {
  const room = {
    roomId: generateRoomId(), hostEmail: email, name: 'Web', inviteCode: freshCode(),
    createdAt: Date.now() - 1000, description: 'private description', ...fields,
  };
  store.data.rooms[room.inviteCode] = room;
  createMeeting(room.roomId, room.inviteCode, room.name, room.hostEmail);
  return room;
}

test('only authorized agent publication checks titles and audiences against invite codes', () => {
  const other = webRoom({ hostEmail: 'other@example.test' });
  const before = disk();
  for (const key of ['name', 'audience']) {
    const input = { name: 'Class', scheduledAt: future(10), publicSchedule: true, [key]: `Group ${other.inviteCode}` };
    assert.throws(() => create(input), { message: 'forbidden' });
    assert.throws(() => runRoomTool('rooms_create', input, { getRoom: id => live.get(id) }, true),
      { message: 'invalid-public-text' });
  }
  assert.deepEqual(disk(), before);
});

test('list filters before counting/paging; every operation is limited to ordinary admin rooms', () => {
  const legacy = webRoom();
  const created = create();
  for (const room of [webRoom({ hostEmail: 'other@example.test' }), webRoom({ e2ee: 'a'.repeat(64) })]) {
    for (const tool of ['rooms_get', 'rooms_status', 'rooms_cancel', 'rooms_reschedule', 'invites_get', 'invites_rotate']) {
      assert.throws(() => run(tool, { roomId: room.roomId, scheduledAt: future(10) }), { message: 'not-found' });
    }
  }
  const expected = { ...created, roomId: legacy.roomId, name: legacy.name, waitingRoom: false };
  assert.deepEqual(run('rooms_get', { roomId: legacy.roomId }), expected);
  assert.deepEqual(run('rooms_list'), { rooms: [created, expected], total: 2, offset: 0, limit: 25 });
  assert.deepEqual(run('rooms_list', { limit: 1, offset: 1 }), { rooms: [expected], total: 2, offset: 1, limit: 1 });
  assert.equal(run('rooms_list', { offset: 2 }).rooms.length, 0);
  for (const args of [{ offset: -1 }, { limit: 0 }, { limit: 101 }]) {
    assert.throws(() => run('rooms_list', args), { message: 'invalid-input' });
  }
  assert.equal(store.data.meetings[legacy.roomId].clock, undefined);
});

test('status exposes live counts and clock state without guest identity or history', () => {
  const scheduledAt = Date.now() - 3600000;
  const { roomId } = webRoom({ scheduledAt, durationMinutes: 1 });
  const id = { roomId };
  live.set(roomId, { peerCount: 2 });
  logMeetingEvent(roomId, 'joined', 'Private guest', 'guest');
  touchMeetingPeak(roomId, 3);
  const result = run('rooms_status', id);
  assert.deepEqual(result, {
    roomId, name: 'Web', scheduledAt: new Date(scheduledAt).toISOString(),
    durationMinutes: 1, waitingRoom: false, status: 'active', peers: 2, joins: 1, peakPeers: 3,
  });
  live.clear();
  assert.equal(run('rooms_status', id).status, 'idle');
  logMeetingEvent(roomId, 'joined', 'Private host');
  assert.equal(run('rooms_status', id).status, 'active');
  pause(roomId, null);
  assert.equal(run('rooms_status', id).status, 'on-break');
});

test('only the current active link is returned; rotation preserves the admission policy', t => {
  const { roomId, inviteCode } = webRoom();
  const id = { roomId };
  assert.ok(run('invites_get', id).inviteCode === inviteCode);
  assert.equal(run('invites_get', id).inviteExpiresAt, null);
  const changed = t.mock.fn();
  inviteEvents.on('changed', changed);
  t.after(() => inviteEvents.off('changed', changed));
  const inviteExpiresAt = future(20);
  const next = run('invites_rotate', { roomId, inviteExpiresAt });
  assert.deepEqual(Object.keys(next).sort(), ['inviteCode', 'inviteExpiresAt', 'roomId', 'waitingRoom']);
  assert.equal(next.roomId, roomId);
  assert.equal(next.waitingRoom, false);
  assert.equal(next.inviteExpiresAt, inviteExpiresAt);
  assert.ok(next.inviteCode !== inviteCode && !activeInvite(inviteCode));
  assert.ok(run('invites_get', id).inviteCode === next.inviteCode);
  assert.ok(disk().meetings[roomId].inviteCode === next.inviteCode);
  assert.equal(changed.mock.callCount(), 1);
  assert.deepEqual(changed.mock.calls[0].arguments, [roomId]);
  for (const fields of [{ inviteRevoked: true }, { inviteExpiresAt: Date.now() - 1 }]) {
    const room = webRoom({ ...fields, waitingRoom: true, scheduledAt: Date.now() + 3600000 });
    const args = { roomId: room.roomId };
    assert.throws(() => run('invites_get', args), { message: 'inactive-invite' });
    assert.throws(() => run('invites_rotate', { ...args, inviteExpiresAt }), { message: 'invalid-expiry' });
    const rotated = run('invites_rotate', args);
    assert.equal(rotated.waitingRoom, true);
    assert.ok(activeInvite(rotated.inviteCode) && rotated.inviteCode !== room.inviteCode);
  }
});

test('reschedule keeps the current invite and rejects starts beyond its deadline', () => {
  const inviteExpiresAt = future(30);
  const { roomId } = create({ inviteExpiresAt, durationMinutes: 90 });
  const { inviteCode } = run('invites_get', { roomId });
  const scheduledAt = future(20);
  const updated = run('rooms_reschedule', { roomId, scheduledAt });
  assert.equal(updated.scheduledAt, scheduledAt);
  assert.equal(updated.durationMinutes, 90);
  assert.equal(updated.status, 'scheduled');
  assert.ok(!('inviteCode' in updated));
  assert.equal(disk().rooms[inviteCode].scheduledAt, Date.parse(scheduledAt));
  assert.equal(disk().rooms[inviteCode].inviteExpiresAt, Date.parse(inviteExpiresAt));
  for (const start of [inviteExpiresAt, future(35)]) {
    assert.throws(() => run('rooms_reschedule', { roomId, scheduledAt: start }), { message: 'invalid-expiry' });
  }
  assert.throws(() => run('rooms_reschedule', { roomId, scheduledAt: future(-10) }), { message: 'invalid-input' });
  const legacy = webRoom();
  run('rooms_reschedule', { roomId: legacy.roomId, scheduledAt, durationMinutes: 30 });
  const row = disk().rooms[legacy.inviteCode];
  assert.equal(row.durationMinutes, 30);
  assert.equal(row.scheduleRevision, 1);
  assert.equal(row.inviteExpiresAt, undefined);
  assert.equal(row.description, legacy.description);
});

test('agent cannot move or resize an occupied, running or paused meeting', () => {
  const scheduledAt = future(10);
  const room = webRoom({ scheduledAt: Date.parse(scheduledAt) });
  const { roomId } = room;
  function blocked() {
    const before = disk();
    const current = { ...room };
    for (const change of [{ scheduledAt: future(20) }, { scheduledAt, durationMinutes: 45 }]) {
      assert.throws(() => run('rooms_reschedule', { roomId, ...change }), { message: 'in-progress' });
      assert.deepEqual(room, current);
      assert.deepEqual(disk(), before);
    }
  }
  live.set(roomId, { peerCount: 1 });
  blocked();
  live.clear();
  logMeetingEvent(roomId, 'joined', 'Host');
  blocked();
  pause(roomId, null);
  blocked();
});

test('cancellation rejects occupied, running and paused rooms without invalidating access', () => {
  const { roomId, inviteCode } = webRoom();
  const cancel = () => run('rooms_cancel', { roomId });
  live.set(roomId, { peerCount: 1 });
  assert.throws(cancel, { message: 'in-progress' });
  live.clear();
  logMeetingEvent(roomId, 'joined', 'Host');
  assert.throws(cancel, { message: 'in-progress' });
  pause(roomId, null);
  assert.throws(cancel, { message: 'in-progress' });
  assert.ok(activeInvite(inviteCode));
  assert.equal(disk().meetings[roomId].closedAt, null);
});

test('cancel commits before notifying the lobby or releasing the idle router', t => {
  const { roomId, inviteCode } = webRoom();
  const close = t.mock.fn();
  live.set(roomId, { peerCount: 0, close });
  const changed = t.mock.fn(() => !!disk().meetings[roomId].closedAt && !disk().rooms[inviteCode]);
  inviteEvents.on('changed', changed);
  t.after(() => inviteEvents.off('changed', changed));
  const save = t.mock.method(store, 'save');
  const result = run('rooms_cancel', { roomId });
  assert.equal(result.status, 'cancelled');
  assert.equal(result.roomId, roomId);
  assert.ok(!('inviteCode' in result));
  assert.equal(save.mock.callCount(), 1);
  assert.equal(changed.mock.callCount(), 1);
  assert.equal(changed.mock.calls[0].result, true);
  assert.equal(close.mock.callCount(), 1);
  assert.equal(disk().meetings[roomId].events.at(-1).type, 'closed');
  assert.ok(!activeInvite(inviteCode));
  assert.throws(() => run('invites_get', { roomId }), { message: 'not-found' });
});

test('failed snapshot replacement rolls back every mutation, including cleared history', t => {
  const room = webRoom();
  const { roomId, inviteCode } = room;
  const close = t.mock.fn();
  live.set(roomId, { peerCount: 0, close });
  const changed = t.mock.fn();
  inviteEvents.on('changed', changed);
  t.after(() => inviteEvents.off('changed', changed));
  const fail = () => { throw new Error('private filesystem details'); };
  for (const cleared of [false, true]) {
    if (cleared) store.retain(0, true);
    const before = JSON.stringify(disk());
    const memory = structuredClone(store.data);
    const rename = t.mock.method(fs, 'renameSync', fail);
    for (const action of [
      () => create(), () => run('invites_rotate', { roomId }),
      () => run('rooms_reschedule', { roomId, scheduledAt: future(5) }), () => run('rooms_cancel', { roomId }),
    ]) {
      assert.throws(action, { message: 'storage' });
      assert.ok(JSON.stringify(disk()) === before);
      assert.ok(isDeepStrictEqual(store.data, memory));
      assert.ok(activeInvite(inviteCode) === room);
      assert.equal(changed.mock.callCount(), 0);
      assert.equal(close.mock.callCount(), 0);
    }
    rename.mock.restore();
  }
  run('rooms_cancel', { roomId });
  assert.ok(!disk().meetings[roomId] && !disk().rooms[inviteCode]);
});

test('reschedule leaves an admission pending; rotation invalidates it and survives a store reload', async t => {
  const { WaitingRoom } = await import('../dist/signaling/WaitingRoom.js');
  const lobby = new WaitingRoom(() => {});
  const invalidate = id => lobby.invalidate(id);
  inviteEvents.on('changed', invalidate);
  t.after(() => inviteEvents.off('changed', invalidate));
  const { roomId } = create();
  const { inviteCode } = run('invites_get', { roomId });
  const original = activeInvite(inviteCode);
  const pending = lobby.enqueue(roomId, 'Guest', inviteCode);
  t.after(() => pending.cancel());
  const scheduledAt = future(60);
  run('rooms_reschedule', { roomId, scheduledAt, durationMinutes: 45 });
  assert.equal(lobby.list(roomId).length, 1);
  assert.ok(activeInvite(inviteCode) === original);
  const next = run('invites_rotate', { roomId });
  assert.equal(lobby.list(roomId).length, 0);
  assert.equal(await pending.result, 'invalid-invite');
  const { store: reloaded } = await import('../dist/store.js?after-rotation');
  const row = reloaded.data.rooms[next.inviteCode];
  assert.ok(!reloaded.data.rooms[inviteCode] && reloaded.data.meetings[roomId].inviteCode === next.inviteCode);
  assert.equal(row.scheduledAt, Date.parse(scheduledAt));
  assert.equal(row.durationMinutes, 45);
  assert.equal(row.scheduleRevision, 1);
  assert.equal(row.waitingRoom, true);
});

test('legacy web timestamps outside the ISO date range do not break room projections', () => {
  const { roomId } = webRoom({ scheduledAt: Number.MAX_SAFE_INTEGER });
  assert.equal(run('rooms_get', { roomId }).scheduledAt, null);
  assert.equal(run('rooms_list').rooms[0].status, 'idle');
});

test('ordinary administrator rooms created through the web handler are visible without leaking private fields', async t => {
  const { Readable } = await import('node:stream');
  const { issueSession } = await import('../dist/auth.js');
  const { handleApi } = await import('../dist/httpApi.js');
  const { logger } = await import('../dist/logger.js');
  t.mock.method(logger, 'info', () => {});
  const req = Readable.from([JSON.stringify({ name: 'Web', description: 'Private note', waitingRoom: false })]);
  req.method = 'POST';
  req.url = '/api/rooms';
  req.headers = {
    host: 'localhost', origin: 'http://localhost', 'x-openroom': '1',
    cookie: `__Host-openroom=${issueSession(email, 'admin')}`,
  };
  const res = {
    setHeader() {}, writeHead(status) { this.status = status; }, end(data) { this.body = JSON.parse(data); },
  };
  await handleApi(req, res);
  assert.equal(res.status, 200);
  const { roomId, inviteCode } = res.body;
  const room = run('rooms_get', { roomId });
  assert.equal(room.name, 'Web');
  assert.equal(room.waitingRoom, false);
  assert.ok(!('hostEmail' in room || 'description' in room || 'inviteCode' in room || 'inviteUrl' in room));
  assert.ok(run('invites_get', { roomId }).inviteCode === inviteCode);
  const rotated = run('invites_rotate', { roomId });
  assert.ok(!activeInvite(inviteCode) && activeInvite(rotated.inviteCode)?.description === 'Private note');
});

test('orphaned rooms, inconsistent owners and closed meetings fail closed', () => {
  const { roomId } = webRoom();
  const meeting = store.data.meetings[roomId];
  for (const record of [{ ...meeting, hostEmail: 'other@example.test' }, { ...meeting, closedAt: Date.now() }, null]) {
    if (record) store.data.meetings[roomId] = record;
    else delete store.data.meetings[roomId];
    assert.equal(run('rooms_list').total, 0);
    assert.throws(() => run('invites_get', { roomId }), { message: 'not-found' });
    assert.throws(() => run('rooms_cancel', { roomId }), { message: 'not-found' });
  }
});
