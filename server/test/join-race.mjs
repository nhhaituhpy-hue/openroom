import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-join-'));
const { store } = await import('../dist/store.js');
const { createMeeting } = await import('../dist/sessions.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');

const sfu = new SfuManager();
const io = createSignalingServer(createServer(), sfu);
const hostEmail = 'owner@example.test';
store.data.sessions.owner = { email: hostEmail, role: 'host', expiresAt: Date.now() + 60000 };

function fixture(roomId) {
  const inviteCode = roomId.toUpperCase();
  const record = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  store.data.rooms[inviteCode] = record;
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  return record;
}

// Dispatch synchronously so no join resumes before the invite changes.
function request(id, data) {
  const socket = Object.assign(new EventEmitter(), {
    id, connected: true, request: { headers: {}, socket: { remoteAddress: '127.0.0.1' } },
    join() {}, to: roomId => io.to(roomId),
  });
  for (const connect of io.of('/').listeners('connection')) connect(socket);
  return new Promise(resolve => socket.emit('join', { displayName: id, ...data }, resolve));
}

try {
  await test('stale guest cannot close a shared router or leak an unused one', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    sfu.workers.push({
      pid: 1,
      async createRouter() {
        return {
          createAudioLevelObserver: () => new EventEmitter(),
          createActiveSpeakerObserver: () => new EventEmitter(),
          close() { this.closed = true; },
        };
      },
    });
    const shared = fixture('shared');
    const guest = request('guest', { inviteCode: shared.inviteCode });
    const host = request('host', { role: 'host', roomId: shared.roomId, token: 'owner' });
    shared.inviteRevoked = true;
    assert.deepEqual(await guest, { error: 'invalid-invite' });
    const result = await host;
    assert.equal(result.ok, true, result.error);
    assert.equal(result.role, 'host');

    const expiring = fixture('idle');
    const alone = request('alone', { inviteCode: expiring.inviteCode });
    expiring.inviteExpiresAt = Date.now();
    assert.deepEqual(await alone, { error: 'invalid-invite' });
    const idle = sfu.getRoom('idle');
    assert.equal(idle.peerCount, 0);
    t.mock.timers.tick(29_999);
    assert.equal(sfu.getRoom('idle'), idle);
    t.mock.timers.tick(1);
    assert.equal(idle.router.closed, true);
    assert.equal(sfu.getRoom('idle'), undefined);
    assert.deepEqual(sfu.getRoom('shared').listPeers().map(p => p.id), ['host']);
  });
} finally {
  for (const room of sfu.listRooms()) room.close();
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
}
