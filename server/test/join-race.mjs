import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-join-'));
// Exercise the real OTP session path without a provider or logging login codes.
process.env.LOG_OTP = '1';
delete process.env.SMTP_HOST;
delete process.env.RESEND_API_KEY;
const { logger } = await import('../dist/logger.js');
const { requestOtp, verifyOtp, revokeSession } = await import('../dist/auth.js');
const { store } = await import('../dist/store.js');
const { createMeeting } = await import('../dist/sessions.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');

const sfu = new SfuManager();
const io = createSignalingServer(createServer(), sfu);
const hostEmail = 'owner@example.test';
Object.assign(store.data.admin, { configured: true, email: 'admin@example.test', allowedDomains: ['example.test'] });

function fixture(roomId) {
  const inviteCode = roomId.toUpperCase();
  const record = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  store.data.rooms[inviteCode] = record;
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  return record;
}

// Dispatch synchronously so no join resumes before the invite changes.
function request(id, data, cookie = '') {
  const socket = Object.assign(new EventEmitter(), {
    id, connected: true, request: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
    use() {}, join() {}, leave() {},
    disconnect() { this.connected = false; this.emit('disconnect'); },
    to: roomId => io.to(roomId),
  });
  for (const connect of io.of('/').listeners('connection')) connect(socket);
  return new Promise(resolve => socket.emit('join', { displayName: id, ...data }, resolve));
}

try {
  await test('stale guest or revoked host cannot close a shared router or leak an unused one', async t => {
    t.mock.method(logger, 'info', () => {});
    t.mock.method(logger, 'warn', () => {});
    const { debugCode } = await requestOtp(hostEmail);
    assert.ok(debugCode);
    const { token } = verifyOtp(hostEmail, debugCode);
    assert.ok(token);
    const cookie = `__Host-openroom=${token}`;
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
    const host = request('host', { role: 'host', roomId: shared.roomId }, cookie);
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

    // Revocation during router creation must deny this host, not close a
    // shared router another authorized join is still waiting for.
    const concurrent = fixture('concurrent');
    const revoked = request('revoked', { role: 'host', roomId: concurrent.roomId }, cookie);
    const listener = request('listener', { inviteCode: concurrent.inviteCode });
    revokeSession(token);
    assert.equal(sfu.getRoom('shared').peerCount, 0, 'revocation disconnects the existing host');
    assert.deepEqual(await revoked, { error: 'unauthorized' });
    assert.equal((await listener).canSpeak, false);
  });
} finally {
  for (const room of sfu.listRooms()) room.close();
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
}
