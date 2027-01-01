import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-templates-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { runRoomTool } = await import('../dist/agentRooms.js');
const { TEMPLATE_FIELDS, templateFromRoom } = await import('../dist/templates.js');

const live = new Map();
const roomBy = (id) => Object.values(store.data.rooms).find((r) => r.roomId === id);
const run = (tool, args = {}) => runRoomTool(tool, args, { getRoom: (id) => live.get(id) }, true);

beforeEach(() => {
  live.clear();
  Object.assign(store.data.admin, { configured: true, email: 'admin@example.test' });
  store.data.rooms = {};
  store.data.meetings = {};
  store.data.recordings = {};
  store.data.templates = {};
  store.save();
});

test('RP-30 a template carries only ordinary settings, never secrets or codes', () => {
  const secret = 'a'.repeat(64);
  const when = new Date(Date.now() + 3_600_000).toISOString();
  const room = run('rooms_create', {
    name: 'Lớp 10', waitingRoom: false, durationMinutes: 45, audience: 'Khối 10',
    description: 'Ôn tập', important: true, e2ee: secret, publicSchedule: true, scheduledAt: when,
  });
  const saved = run('templates_save', { roomId: room.roomId, name: 'Mẫu lớp 10' });
  const tpl = saved.template;
  assert.deepEqual(Object.keys(tpl).sort(), ['createdAt', 'description', 'durationMinutes', 'id', 'important', 'name', 'audience', 'waitingRoom'].sort());
  assert.ok(TEMPLATE_FIELDS.every((k) => k in tpl));
  for (const forbidden of ['e2ee', 'inviteCode', 'publicSchedule', 'scheduledAt', 'inviteExpiresAt', 'guests', 'recordings', 'hostEmail']) {
    assert.ok(!(forbidden in tpl), `a template never holds ${forbidden}`);
  }
  assert.ok(!JSON.stringify(tpl).includes(secret), 'the secret is not in the template');
  const synthetic = { ...roomBy(room.roomId), publicSchedule: true, e2ee: secret, inviteCode: 'ABCD2345', guests: ['x'], recordings: ['r'] };
  const fromRoom = templateFromRoom(synthetic);
  assert.ok(!('e2ee' in fromRoom) && !('publicSchedule' in fromRoom) && !('inviteCode' in fromRoom));
  assert.ok(!('guests' in fromRoom) && !('recordings' in fromRoom));
});

test('RP-30 applying a template makes a new room with the same settings and nothing else', () => {
  const when = new Date(Date.now() + 3_600_000).toISOString();
  const source = run('rooms_create', {
    name: 'Lớp 10', waitingRoom: true, durationMinutes: 45, audience: 'Khối 10',
    description: 'Ôn tập', important: true, publicSchedule: true, scheduledAt: when,
  });
  const tpl = run('templates_save', { roomId: source.roomId, name: 'Mẫu lớp 10' }).template;
  const copy = run('templates_create', { id: tpl.id, name: 'Lớp 11' });
  const a = roomBy(source.roomId);
  const b = roomBy(copy.roomId);
  assert.notEqual(b.inviteCode, a.inviteCode, 'a fresh invite code, not the old one');
  assert.notEqual(b.roomId, a.roomId);
  assert.equal(b.name, 'Lớp 11');
  assert.equal(b.waitingRoom, a.waitingRoom);
  assert.equal(b.durationMinutes, 45);
  assert.equal(b.description, a.description);
  assert.equal(b.audience, a.audience);
  assert.equal(b.important, true);
  assert.equal(a.publicSchedule, true, 'the source room was public');
  assert.notEqual(b.publicSchedule, true, 'the public flag is not copied');
  assert.equal(b.e2ee, undefined);
  assert.equal(a.name, 'Lớp 10', 'the source room is unchanged');
  assert.deepEqual(store.data.recordings, {}, 'no recording is copied');
  assert.equal(Object.keys(store.data.templates).length, 1);
  assert.equal(run('templates_delete', { id: tpl.id }).deleted, true);
  assert.equal(run('templates_list').templates.length, 0);
  assert.throws(() => run('templates_create', { id: 'nope' }), /not-found/);
});
