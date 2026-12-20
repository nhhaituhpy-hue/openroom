import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { mock } from 'node:test';

const dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-create-'));
try {
  const { store } = await import('../dist/store.js');
  const { handleApi } = await import('../dist/httpApi.js');
  const file = join(dir, 'openroom.json');
  const disk = () => JSON.parse(readFileSync(file, 'utf8'));
  const { randomBytes, createHash } = await import('node:crypto');
  const cookie = randomBytes(32).toString('hex');
  store.data.sessions['cookie:' + createHash('sha256').update(cookie).digest('hex')] = { email: 'owner@example.test', role: 'host', expiresAt: Date.now() + 60000 };
  store.save();
  const save = mock.method(store, 'save'); // Count real writes to the disposable store.

  async function create() {
    const req = Readable.from([JSON.stringify({ name: 'Retry', e2ee: 'a'.repeat(64) })]);
    req.method = 'POST';
    req.url = '/api/rooms';
    req.headers = { host: 'localhost', origin: 'http://localhost', 'x-openroom': '1', cookie: '__Host-openroom=' + cookie };
    const res = {
      setHeader() {},
      writeHead(status) { this.status = status; },
      end(body) { this.body = JSON.parse(body); },
    };
    assert.equal(await handleApi(req, res), true);
    return { status: res.status, body: res.body };
  }

  // Prevent the real temporary write. Even an immediate retry must not see a phantom room.
  const blocked = `${file}.tmp`;
  mkdirSync(blocked);
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(create(), { code: 'EISDIR' });
    assert.equal(Object.keys(store.data.rooms).length, 0, 'failed create left a room in memory');
    assert.equal(Object.keys(store.data.meetings).length, 0, 'failed create left a meeting in memory');
    const persisted = disk();
    assert.equal(Object.keys(persisted.rooms).length, 0);
    assert.equal(Object.keys(persisted.meetings).length, 0);
  }
  rmSync(blocked, { recursive: true });
  save.mock.resetCalls();
  const created = await create();
  assert.equal(created.status, 200);
  assert.equal(save.mock.callCount(), 1, 'room and meeting must commit in one save');
  const { roomId, inviteCode } = created.body;
  assert.ok(roomId && inviteCode);
  const saved = disk();
  assert.ok(saved.rooms[inviteCode]?.roomId === roomId && saved.meetings[roomId]?.inviteCode === inviteCode);
  const retry = await create();
  assert.ok(retry.status === 200 && retry.body.roomId === roomId && retry.body.inviteCode === inviteCode);
  assert.equal(save.mock.callCount(), 1, 'a successful replay must not write again');

  // Simulate an older split write that persisted the invite but not its meeting.
  delete store.data.meetings[roomId];
  store.save();
  save.mock.resetCalls();
  const orphan = await create();
  assert.equal(orphan.status, 409, 'an orphaned room is not a successful retry');
  assert.deepEqual(Object.keys(orphan.body), ['error']);
  assert.equal(save.mock.callCount(), 0);
  assert.equal(Object.keys(store.data.rooms).length, 1);
  assert.equal(Object.keys(store.data.meetings).length, 0);
  console.log('PASS: atomic room creation, rollback, retry and orphan rejection');
} finally {
  mock.restoreAll();
  rmSync(dir, { recursive: true, force: true });
}
