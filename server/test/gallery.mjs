import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import { Room } from '../dist/sfu/Room.js';
import { Peer } from '../dist/sfu/Peer.js';
import { config } from '../dist/config.js';

// Exercise real selection and consumer reconciliation. Only the transport and
// its RTP endpoints are stand-ins: no network, browser or device is required.
function fixture(t) {
  t.mock.property(config, 'activeSpeakerVideoCount', 1);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('gallery');
  room.router = { close() {} };
  t.after(() => room.close());
  function add(id, role = 'guest') {
    const peer = new Peer(id, id, role);
    room.addPeer(peer);
    return peer;
  }
  function publish(peer, mediaType) {
    peer.canSpeak = true;
    const id = `${peer.id}-${mediaType}`;
    const producer = { id, kind: mediaType === 'mic' ? 'audio' : 'video', appData: { mediaType },
      close() { this.closed = true; } };
    peer.producers.set(id, producer);
    room.producerPeer.set(id, peer.id);
    return producer;
  }
  function viewer(id, role) {
    const peer = add(id, role);
    peer.rtpCapabilities = {};
    peer.recvTransport = {
      close() { this.closed = true; },
      async consume({ producerId }) {
        return { id: `recv-${producerId}`, producerId, on() {}, close() { this.closed = true; } };
      },
    };
    return peer;
  }
  const host = viewer('teacher', 'host');
  const other = viewer('cohost', 'host');
  const listener = viewer('listener', 'guest');
  const first = add('first');
  const last = add('last');
  publish(first, 'webcam');
  publish(last, 'webcam');
  publish(first, 'mic');
  room.speakerHold.set(first.id, Date.now() + 10_000);
  publish(first, 'screen');
  return { room, host, other, listener, first, last, publish };
}

const received = peer => [...peer.consumers.values()].map(c => c.producerId).sort();
const normal = ['first-mic', 'first-screen', 'first-webcam'];

test('a host can page to an off-stage camera without switching audio, screen or other viewers', async t => {
  const { room, host, other, listener, last } = fixture(t);
  room.recompute();
  await tick();
  assert.deepEqual(received(host), normal);
  const mic = host.consumers.get('recv-first-mic');
  const screen = host.consumers.get('recv-first-screen');
  assert.equal(room.setGallery(host, [last.id]), true);
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen', 'last-webcam']);
  room.recompute();
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen', 'last-webcam']);
  assert.deepEqual(received(other), normal);
  assert.deepEqual(received(listener), normal);
  assert.equal(room.setGallery(host, null), true);
  await tick();
  assert.deepEqual(received(host), normal);
  assert.equal(host.consumers.get('recv-first-mic'), mic);
  assert.equal(host.consumers.get('recv-first-screen'), screen);
});

test('only a current host can request a bounded, distinct page of admitted guests', async t => {
  const { room, host, other, listener, first, last } = fixture(t);
  room.recompute();
  assert.equal(room.setGallery(host, [last.id]), true);
  assert.equal(room.setGallery(listener, [last.id]), false);
  assert.equal(room.setGallery(new Peer(host.id, 'stale', 'host'), [first.id]), false);
  for (const ids of [undefined, false, 'first', {}, [123], ['absent'], [other.id], [host.id], [first.id, last.id]]) {
    assert.equal(room.setGallery(host, ids), false);
  }
  config.activeSpeakerVideoCount = 2;
  assert.equal(room.setGallery(host, [first.id, first.id]), false);
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen', 'last-webcam']);
  room.removePeer(last.id);
  assert.equal(room.setGallery(host, [last.id]), false);
  assert.equal(room.setGallery(host, []), true);
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen']);
});

test('a late consumer cannot resurrect an old page or exceed the video budget', async t => {
  const { room, host, first, last } = fixture(t);
  room.recompute();
  await tick();
  const { promise, resolve } = Promise.withResolvers();
  const consume = host.recvTransport.consume;
  const delayed = await consume({ producerId: 'last-webcam' });
  host.recvTransport.consume = opts => opts.producerId === 'last-webcam' ? promise : consume(opts);
  room.setGallery(host, [last.id]);
  room.setGallery(host, [first.id]);
  resolve(delayed);
  await tick();
  assert.equal(delayed.closed, true);
  assert.deepEqual(received(host), normal);
});

test('listener slots follow opt-in publication, pause and revocation even under all-forwarding', async t => {
  const { room, host, other, listener, publish } = fixture(t);
  config.forwardPolicy = 'all';
  room.setGallery(host, [listener.id]);
  room.recompute();
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen']);
  assert.equal(listener.canSpeak, false);
  const cam = publish(listener, 'webcam');
  room.recompute();
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen', 'listener-webcam']);
  assert.deepEqual(received(other), [...normal, 'last-webcam', 'listener-webcam']);
  cam.paused = true;
  room.recompute();
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen']);
  cam.paused = false;
  listener.canSpeak = false;
  room.recompute();
  await tick();
  assert.deepEqual(received(host), ['first-mic', 'first-screen']);
  host.releaseMedia();
  assert.equal(host.gallery, null);
});

test('signaling binds the gallery to the authenticated, joined host and rejects changes on break', async t => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createServer } = await import('node:http');
  const dir = mkdtempSync(join(tmpdir(), 'or-gallery-'));
  t.mock.property(config, 'dataDir', dir);
  const { issueSession, revokeSession } = await import('../dist/auth.js');
  const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
  const { store } = await import('../dist/store.js');
  const { createMeeting } = await import('../dist/sessions.js');
  const { logger } = await import('../dist/logger.js');
  t.mock.method(logger, 'info', () => {});
  const roomId = 'classroom';
  const inviteCode = 'SAMPLE';
  const hostEmail = 'teacher@example.test';
  Object.assign(store.data.admin, { configured: true, email: 'admin@example.test', allowedDomains: ['example.test'] });
  store.data.rooms[inviteCode] = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  const room = new Room(roomId);
  room.router = { close() {} };
  const io = createSignalingServer(createServer(), { getRoom: () => room, getOrCreateRoom: async () => room });
  const token = issueSession(hostEmail, 'host');
  t.after(async () => {
    revokeSession(token);
    room.close();
    await io.close();
    store.save();
    rmSync(dir, { recursive: true, force: true });
  });
  function connect(id, cookie = '') {
    const socket = Object.assign(new EventEmitter(), {
      id, connected: true, request: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
      join() {}, leave() {}, use() {}, to: () => io.to(roomId),
      disconnect() { this.connected = false; this.emit('disconnect'); },
    });
    for (const connection of io.of('/').listeners('connection')) connection(socket);
    return (event, data) => new Promise(resolve => {
      assert.ok(socket.emit(event, data, resolve), `missing handler: ${event}`);
    });
  }
  const host = connect('teacher', `__Host-openroom=${token}`);
  const guest = connect('student');
  const page = { peerIds: ['student'] };
  assert.equal((await host('gallery:set', page)).error, 'forbidden');
  assert.ok((await host('join', { roomId, displayName: 'teacher', role: 'host' })).ok);
  assert.ok((await guest('join', { inviteCode, displayName: 'student' })).ok);
  assert.equal((await guest('gallery:set', page)).error, 'forbidden');
  assert.equal((await host('gallery:set', { peerIds: ['outsider'] })).error, 'invalid-gallery');
  assert.ok((await host('gallery:set', page)).ok);
  assert.deepEqual(room.getPeer('teacher').gallery, page.peerIds);
  assert.ok((await host('meeting:pause', {})).ok);
  assert.equal((await host('gallery:set', page)).error, 'on-break');
  assert.equal(room.getPeer('teacher').gallery, null);
});

test('rapid requests for the same camera reuse in-flight work and preserve a single subscription', async t => {
  const { room, host, last } = fixture(t);
  room.recompute();
  await tick();
  const consume = host.recvTransport.consume;
  let starts = 0;
  host.recvTransport.consume = opts => { starts++; return consume(opts); };
  for (let i = 0; i < 10; i++) room.setGallery(host, [last.id]);
  await tick();
  assert.equal(starts, 1);
  assert.deepEqual(received(host), ['first-mic', 'first-screen', 'last-webcam']);
});
