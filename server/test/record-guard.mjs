import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-guard-'));
const { issueSession } = await import('../dist/auth.js');
const { store } = await import('../dist/store.js');
const { createMeeting } = await import('../dist/sessions.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
const sfu = new SfuManager();
const io = createSignalingServer(createServer(), sfu);
const hostEmail = 'owner@example.test';
Object.assign(store.data.admin, { configured: true, email: hostEmail });
const observer = () => Object.assign(new EventEmitter(), { async addProducer() {}, async removeProducer() {} });
sfu.workers.push({ async createRouter() {
  return { createAudioLevelObserver: observer, createActiveSpeakerObserver: observer, close() {} };
} });
after(async () => {
  for (const room of sfu.listRooms()) room.close();
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});


test('only an authenticated host receives the remaining login lifetime, not a new session', async t => {
  const roomId = 'guard', inviteCode = 'GUARD';
  store.data.rooms[inviteCode] = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const cookie = `__Host-openroom=${issueSession(hostEmail, 'admin', 600_000)}`;
  t.mock.timers.tick(42_000);
  // Even a guest who happens to have a login cookie gets no host-only data.
  async function joinAs(id, data) {
    const socket = Object.assign(new EventEmitter(), {
      id, connected: true, request: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
      use() {}, join() {}, leave() {}, to: target => io.to(target),
    });
    for (const handler of io.of('/').listeners('connection')) handler(socket);
    t.after(() => socket.emit('leave'));
    const ack = await new Promise(resolve => socket.emit('join', { displayName: id, ...data }, resolve));
    assert.equal(ack.ok, true, ack.error);
    assert.equal(JSON.stringify(ack).includes(cookie.split('=')[1]), false);
    return ack;
  }
  const guest = await joinAs('guest', { inviteCode });
  assert.equal('sessionRemainingMs' in guest, false);
  const host = await joinAs('host', { role: 'host', roomId });
  assert.equal(host.sessionRemainingMs, 558_000);
});
