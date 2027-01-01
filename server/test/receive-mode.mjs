import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import test, { after } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-receive-'));
const { Room } = await import('../dist/sfu/Room.js');
const { Peer } = await import('../dist/sfu/Peer.js');
const { config } = await import('../dist/config.js');
const { issueSession } = await import('../dist/auth.js');
const { store } = await import('../dist/store.js');
const { createMeeting } = await import('../dist/sessions.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');

// ---- Room policy -----------------------------------------------------------

function roomFixture(t) {
  t.mock.property(config, 'activeSpeakerVideoCount', 2);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('receive');
  room.router = { close() {} };
  t.after(() => room.close());
  const publish = (peer, mediaType) => {
    peer.canSpeak = true;
    const id = `${peer.id}-${mediaType}`;
    const producer = {
      id,
      kind: mediaType === 'mic' ? 'audio' : 'video',
      appData: { mediaType },
      close() { this.closed = true; },
    };
    peer.producers.set(id, producer);
    room.producerPeer.set(id, peer.id);
    return producer;
  };
  const viewer = (id, role = 'guest') => {
    const peer = new Peer(id, id, role);
    room.addPeer(peer);
    peer.rtpCapabilities = {};
    peer.recvTransport = {
      close() { this.closed = true; },
      async consume({ producerId }) {
        return { id: `recv-${producerId}`, producerId, on() {}, close() { this.closed = true; } };
      },
    };
    return peer;
  };
  const host = viewer('teacher', 'host');
  const quiet = viewer('quiet');
  const other = viewer('other');
  publish(host, 'mic');
  publish(host, 'webcam');
  publish(host, 'screen');
  // The default fixed audio policy forwards microphones that are speaking.
  room.speakerHold.set(host.id, Date.now() + 10_000);
  return { room, host, quiet, other, publish, viewer };
}

const received = (peer) => [...peer.consumers.values()].map((c) => c.producerId).sort();
const full = ['teacher-mic', 'teacher-screen', 'teacher-webcam'];

test('a viewer in listen mode receives audio and screen but no camera, and others are unchanged', async (t) => {
  const { room, host, quiet, other } = roomFixture(t);
  room.recompute();
  await tick();
  assert.deepEqual(received(quiet), full);
  assert.deepEqual(received(other), full);

  const mic = quiet.consumers.get('recv-teacher-mic');
  const screen = quiet.consumers.get('recv-teacher-screen');
  const camera = quiet.consumers.get('recv-teacher-webcam');
  assert.equal(room.setReceiveMode(quiet, 'listen'), true);
  await tick();
  assert.deepEqual(received(quiet), ['teacher-mic', 'teacher-screen']);
  assert.equal(camera.closed, true, 'the camera consumer is closed');
  assert.equal(quiet.consumers.get('recv-teacher-mic'), mic, 'audio is not renegotiated');
  assert.equal(quiet.consumers.get('recv-teacher-screen'), screen, 'screen share is not renegotiated');
  assert.deepEqual(received(other), full);
  assert.deepEqual(received(host), [], 'the publisher receives nothing from itself');

  // Later recomputes (speaker changes, stage changes) must keep the camera off.
  room.recompute();
  await tick();
  assert.deepEqual(received(quiet), ['teacher-mic', 'teacher-screen']);

  assert.equal(room.setReceiveMode(quiet, 'all'), true);
  await tick();
  assert.deepEqual(received(quiet), full);
  assert.equal(quiet.consumers.get('recv-teacher-mic'), mic);
  assert.equal(quiet.consumers.get('recv-teacher-screen'), screen);
});

test('listen mode holds across new cameras and closes a camera consumer that resolves late', async (t) => {
  const { room, host, quiet, viewer, publish } = roomFixture(t);
  room.recompute();
  await tick();
  assert.equal(room.setReceiveMode(quiet, 'listen'), true);
  await tick();

  // A new guest camera appears on stage while quiet is in listen mode.
  const late = viewer('late');
  publish(late, 'webcam');
  room.recompute();
  await tick();
  assert.deepEqual(received(quiet), ['teacher-mic', 'teacher-screen']);

  // Turning cameras back on starts a consume that is still in flight when the
  // viewer changes their mind again; its result must not resurrect video.
  const { promise, resolve } = Promise.withResolvers();
  const consume = quiet.recvTransport.consume;
  const held = await consume({ producerId: 'late-webcam' });
  quiet.recvTransport.consume = (opts) => opts.producerId === 'late-webcam' ? promise : consume(opts);
  room.setReceiveMode(quiet, 'all');
  assert.equal(room.setReceiveMode(quiet, 'listen'), true);
  resolve(held);
  await tick();
  assert.equal(held.closed, true);
  assert.deepEqual(received(quiet), ['teacher-mic', 'teacher-screen']);

  // And it does come back once allowed, including the camera that was waiting.
  quiet.recvTransport.consume = consume;
  room.setReceiveMode(quiet, 'all');
  await tick();
  assert.deepEqual(received(quiet), ['late-webcam', ...full]);
});

test('only a current peer can change receive mode and unknown values are rejected', async (t) => {
  const { room, host, quiet, other } = roomFixture(t);
  room.recompute();
  await tick();
  for (const mode of [undefined, null, 'off', 'camera', 1, true, {}, []]) {
    assert.equal(room.setReceiveMode(quiet, mode), false, JSON.stringify(mode));
  }
  assert.equal(quiet.receiveMode, 'all');
  assert.equal(room.setReceiveMode(new Peer(quiet.id, 'stale'), 'listen'), false, 'a stale peer object');
  assert.equal(room.setReceiveMode(new Peer('absent', 'absent'), 'listen'), false);
  assert.equal(room.setReceiveMode(quiet, 'listen'), true);
  assert.equal(room.setReceiveMode(quiet, 'listen'), true, 'repeating the current value is accepted');
  assert.equal(room.setReceiveMode(host, 'listen'), true, 'a host may also choose listen mode');
  await tick();
  assert.deepEqual(received(host), [], 'a host receives nothing from itself');
  assert.deepEqual(received(quiet), ['teacher-mic', 'teacher-screen']);
  assert.deepEqual(received(other), full);

  room.removePeer(quiet.id);
  assert.equal(room.setReceiveMode(quiet, 'all'), false, 'a removed peer cannot change mode');
});

// ---- Signaling ------------------------------------------------------------

const sfu = new SfuManager();
const io = createSignalingServer(createServer(), sfu);
const hostEmail = 'owner@example.test';
Object.assign(store.data.admin, { configured: true, email: hostEmail });
const observer = () => Object.assign(new EventEmitter(), { async addProducer() {}, async removeProducer() {} });
sfu.workers.push({
  async createRouter() {
    return { createAudioLevelObserver: observer, createActiveSpeakerObserver: observer, close() {} };
  },
});
after(async () => {
  for (const room of sfu.listRooms()) room.close();
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

const send = (socket, event, data) => new Promise((resolve) => socket.emit(event, data, resolve));
let nextId = 0;
function sendTransport() {
  return {
    id: 'send',
    close() { this.closed = true; },
    async produce({ kind, appData }) {
      return Object.assign(new EventEmitter(), {
        kind, appData, id: `p${++nextId}`, observer: new EventEmitter(),
        close() { this.closed = true; this.emit('@close'); this.observer.emit('close'); },
      });
    },
  };
}
function recvTransport() {
  return {
    close() { this.closed = true; },
    async consume({ producerId }) {
      return { id: `recv-${producerId}`, producerId, on() {}, close() { this.closed = true; } };
    },
  };
}
const publish = (socket, mediaType) => send(socket, 'produce', {
  transportId: 'send', kind: mediaType === 'mic' ? 'audio' : 'video', appData: { mediaType },
});
function rawSocket(id, cookie = '') {
  return Object.assign(new EventEmitter(), {
    id, connected: true, request: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
    use() {}, join() {}, leave() {}, to: (target) => io.to(target),
  });
}

test('signaling applies receive mode for the joined peer and rejects other requests', async (t) => {
  const roomId = 'receive-signal', inviteCode = 'RECEIVESIGNAL';
  store.data.rooms[inviteCode] = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  const connect = async (id, host = false) => {
    const cookie = host ? `__Host-openroom=${issueSession(hostEmail, 'admin')}` : '';
    const socket = rawSocket(id, cookie);
    for (const handler of io.of('/').listeners('connection')) handler(socket);
    const result = await send(socket, 'join', {
      displayName: id, ...(host ? { roomId, role: 'host' } : { inviteCode }),
    });
    assert.equal(result.ok, true, result.error);
    sfu.getRoom(roomId).getPeer(id).sendTransport = sendTransport();
    t.after(() => socket.emit('leave'));
    return socket;
  };
  const host = await connect('teacher', true);
  const guest = await connect('quiet');
  const room = sfu.getRoom(roomId);
  t.after(() => room.close());
  for (const kind of ['mic', 'webcam', 'screen']) assert.ok((await publish(host, kind)).ok, kind);
  room.speakerHold.set('teacher', Date.now() + 10_000);

  const peer = room.getPeer('quiet');
  peer.rtpCapabilities = {};
  peer.recvTransport = recvTransport();
  room.recompute();
  await tick();
  assert.deepEqual(received(peer), ['p1', 'p2', 'p3'], 'mic, webcam and screen by publish order');

  assert.deepEqual(await send(guest, 'receive-mode:set', { mode: 'listen' }), { ok: true, mode: 'listen' });
  await tick();
  const kinds = [...peer.consumers.values()].map((c) => c.producerId).sort();
  assert.equal(kinds.length, 2, 'camera consumer is gone');
  assert.equal(peer.consumers.size, 2);
  const cameras = [...room.getPeer('teacher').producers.values()].filter((p) => p.appData.mediaType === 'webcam');
  assert.ok(cameras.every((p) => ![...peer.consumers.values()].some((c) => c.producerId === p.id)));

  assert.deepEqual(await send(guest, 'receive-mode:set', { mode: 'off' }), { error: 'invalid-mode' });
  assert.deepEqual(await send(guest, 'receive-mode:set', null), { error: 'invalid-mode' });
  assert.equal(peer.receiveMode, 'listen');

  // A socket that never joined the room cannot change anything.
  const stranger = rawSocket('stranger');
  for (const handler of io.of('/').listeners('connection')) handler(stranger);
  assert.deepEqual(await send(stranger, 'receive-mode:set', { mode: 'all' }), { error: 'forbidden' });

  assert.deepEqual(await send(guest, 'receive-mode:set', { mode: 'all' }), { ok: true, mode: 'all' });
  await tick();
  assert.equal(peer.consumers.size, 3);
  assert.equal(peer.receiveMode, 'all');
});
