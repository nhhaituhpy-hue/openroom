// Run from a built repo with loadtest dependencies installed. No mail or devices.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-flow-'));
process.env.DATA_DIR = dir;
const { logger } = await import('../server/dist/logger.js');
logger.info = () => {};
const { store } = await import('../server/dist/store.js');
const { createMeeting } = await import('../server/dist/sessions.js');
const { Room } = await import('../server/dist/sfu/Room.js');
const { createSignalingServer } = await import('../server/dist/signaling/signalingServer.js');
const server = http.createServer();
const room = new Room('demo');
room.router = { rtpCapabilities: {}, close() {} }; // signaling only
const signaling = createSignalingServer(server, { getRoom: () => room, getOrCreateRoom: () => room });
const clients = [];
const email = 'demo@example.test';
const token = randomUUID();
store.data.sessions[token] = { role: 'host', email, expiresAt: Date.now() + 60_000 };
store.data.rooms.DEMO = { roomId: room.id, hostEmail: email };
createMeeting(room.id, 'DEMO', 'Demo', email);
await new Promise(resolve => server.listen(Number(process.env.PRIVACY_TEST_PORT || 0), '127.0.0.1', resolve));
function client() {
  const socket = io(`http://127.0.0.1:${server.address().port}`, { transports: ['websocket'], reconnection: false });
  clients.push(socket);
  return socket;
}
const send = (socket, event, data) => socket.timeout(2000).emitWithAck(event, data);
const guest = { displayName: 'Listener', inviteCode: 'DEMO' };
const host = { displayName: 'Teacher', role: 'host', token, roomId: room.id };
const notice = socket => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(Error('notice timed out')), 2000);
  socket.once('recording:state', active => { clearTimeout(timer); resolve(active); });
});
try {
  const a = client(), b = client(), listener = client();
  assert.equal((await send(a, 'join', host)).ok, true);
  assert.equal((await send(b, 'join', host)).ok, true);
  assert.equal((await send(listener, 'join', guest)).recording, false);
  const record = (s, active) => send(s, 'recording:set', { active });
  assert.equal((await record(listener, true)).error, 'forbidden');
  assert.equal((await record(a, 'true')).error, 'forbidden');
  const start = notice(listener);
  assert.equal((await record(a, true)).ok, true);
  assert.equal(await start, true);
  assert.equal((await send(client(), 'join', guest)).recording, true);
  await record(b, true);
  await record(a, false);
  assert.equal((await send(client(), 'join', guest)).recording, true);
  const end = notice(listener);
  b.disconnect();
  assert.equal(await end, false);
  const restart = notice(listener);
  await record(a, true);
  assert.equal(await restart, true);
  const paused = notice(listener);
  assert.equal((await send(a, 'meeting:pause', {})).ok, true);
  assert.equal(await paused, false);
  assert.equal((await record(a, true)).error, 'forbidden');
  await send(a, 'meeting:resume', {});
  assert.equal((await send(client(), 'join', guest)).recording, false);
  await record(a, true);
  delete store.data.sessions[token];
  assert.equal((await record(a, false)).ok, true);
  assert.equal((await record(a, true)).error, 'forbidden');
  console.log('PASS recording notice: guest, late join, two hosts, disconnect, break, expired session');
} finally {
  clients.forEach(s => s.disconnect());
  await signaling.close();
  room.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
