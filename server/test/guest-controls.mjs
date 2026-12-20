import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after } from 'node:test';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-controls-'));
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
  await io.close();
  rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

// Exercise real signaling + Room, with no listening port or capture devices.
const send = (socket, event, data) => new Promise(resolve => socket.emit(event, data, resolve));
let nextId = 0;
function transport() {
  return {
    id: 'send', close() { this.closed = true; },
    async produce({ kind, appData }) {
      return Object.assign(new EventEmitter(), {
        kind, appData, id: String(++nextId), observer: new EventEmitter(),
        close() { this.closed = true; this.emit('@close'); this.observer.emit('close'); },
      });
    },
  };
}
const publish = (socket, mediaType, shareId) => send(socket, 'produce', {
  transportId: 'send', kind: mediaType === 'mic' ? 'audio' : 'video', appData: { mediaType, shareId },
});
async function fixture(t) {
  const roomId = `room${++nextId}`, inviteCode = roomId.toUpperCase();
  store.data.rooms[inviteCode] = { roomId, inviteCode, hostEmail, name: roomId, createdAt: Date.now() };
  createMeeting(roomId, inviteCode, roomId, hostEmail);
  async function connect(id, host = false) {
    const cookie = host ? `__Host-openroom=${issueSession(hostEmail, 'admin')}` : '';
    const socket = Object.assign(new EventEmitter(), {
      id, connected: true, request: { headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } },
      use() {}, join() {}, leave() {}, to: target => io.to(target),
    });
    for (const handler of io.of('/').listeners('connection')) handler(socket);
    const result = await send(socket, 'join', { displayName: id, ...(host ? { roomId, role: 'host' } : { inviteCode }) });
    assert.equal(result.ok, true, result.error);
    sfu.getRoom(roomId).getPeer(id).sendTransport = transport();
    t.after(() => socket.emit('leave'));
    return socket;
  }
  const host = await connect('host', true), guest = await connect('guest');
  const room = sfu.getRoom(roomId);
  t.after(() => room.close());
  return { host, guest, room, connect, peer: room.getPeer('guest') };
}
const target = { peerId: 'guest' };

test('finishing returns the speaker to listener without leaving; they may raise again', async t => {
  const { guest, host, peer, room } = await fixture(t);
  host.emit('approve-speak', target);
  for (const kind of ['mic', 'webcam']) assert.ok((await publish(guest, kind)).ok);
  const tracks = [...peer.producers.values()];
  guest.emit('finish-speaking');
  assert.equal(peer.canSpeak, false);
  assert.equal(room.getPeer(peer.id), peer);
  assert.equal(peer.producers.size, 0);
  assert.ok(tracks.every(p => p.closed));
  for (const kind of ['mic', 'webcam', 'screen']) assert.equal((await publish(guest, kind)).error, 'not-authorized');
  guest.emit('raise-hand');
  assert.equal(peer.handRaised, true);
  host.emit('approve-speak', target);
  assert.ok((await publish(guest, 'mic')).ok);
});

test('a guest needs a separate, single-use share approval; hosts can still share directly', async t => {
  const { guest, host, peer } = await fixture(t);
  guest.emit('request-share');
  assert.ok(!peer.publicInfo().shareId);
  assert.ok((await publish(host, 'screen')).ok);
  host.emit('approve-speak', target);
  assert.equal((await publish(guest, 'screen')).error, 'not-authorized');
  guest.emit('request-share');
  const shareId = peer.publicInfo().shareId;
  assert.ok(shareId);
  guest.emit('approve-share', { ...target, shareId });
  assert.equal((await publish(guest, 'screen', shareId)).error, 'not-authorized');
  host.emit('stop-share', { ...target, shareId }); // decline
  assert.equal(peer.publicInfo().shareId, null);
  guest.emit('request-share');
  const next = peer.publicInfo().shareId;
  assert.notEqual(next, shareId);
  host.emit('approve-share', { ...target, shareId }); // stale decision
  assert.equal(peer.publicInfo().shareApproved, false);
  host.emit('approve-share', { ...target, shareId: next });
  assert.equal(peer.publicInfo().shareApproved, true);
  assert.equal(peer.producers.size, 0);
  assert.equal((await publish(guest, 'screen', shareId)).error, 'not-authorized');
  const mic = await publish(guest, 'mic');
  const screen = await publish(guest, 'screen', next);
  assert.ok(screen.ok);
  assert.equal((await publish(guest, 'screen', next)).error, 'not-authorized');
  host.emit('stop-share', { ...target, shareId: next });
  assert.equal(peer.screenProducer, undefined);
  assert.equal(peer.audioProducer.id, mic.id);
  assert.equal((await publish(guest, 'screen', next)).error, 'not-authorized');
});

function approveShare({ host, guest, peer }) {
  guest.emit('request-share');
  const shareId = peer.publicInfo().shareId;
  assert.ok(shareId);
  host.emit('approve-share', { ...target, shareId });
  assert.equal(peer.publicInfo().shareApproved, true);
  return shareId;
}

test('one pending screen per guest; late producers cannot survive a new grant', async t => {
  const f = await fixture(t);
  const { host, guest, peer } = f;
  host.emit('approve-speak', target);
  const shareId = approveShare(f);
  const pending = [];
  const original = peer.sendTransport.produce;
  peer.sendTransport.produce = data => new Promise(resolve => pending.push(async () => {
    const p = await original(data);
    resolve(p);
    return p;
  }));
  const first = publish(guest, 'screen', shareId);
  const duplicate = publish(guest, 'screen', shareId);
  assert.equal(pending.length, 1);
  assert.equal((await duplicate).error, 'not-authorized');
  guest.emit('stop-share', { shareId });
  const next = approveShare(f);
  const late = await pending.shift()();
  assert.equal((await first).error, 'send cancelled');
  assert.ok(late.closed);
  assert.equal(peer.publicInfo().shareId, next);
  const cam = publish(guest, 'webcam');
  host.emit('revoke-speak', target);
  host.emit('approve-speak', target);
  const stale = await pending.shift()();
  assert.equal((await cam).error, 'send cancelled');
  assert.ok(stale.closed);
  assert.equal(peer.producers.size, 0);
});

test('stop, cancel, finish, revoke, pause and rejoin never carry over a share grant', async t => {
  const f = await fixture(t);
  const { guest, host, peer, room, connect } = f;
  host.emit('approve-speak', target);
  for (const action of ['cancel', 'close', 'finish', 'revoke', 'break', 'rejoin']) {
    const shareId = approveShare(f);
    if (action === 'cancel') guest.emit('stop-share', { shareId });
    else {
      const screen = await publish(guest, 'screen', shareId);
      assert.ok(screen.ok);
      if (action === 'close') guest.emit('closeProducer', { producerId: screen.id });
      if (action === 'finish') guest.emit('finish-speaking');
      if (action === 'revoke') host.emit('revoke-speak', target);
      if (action === 'break') {
        assert.ok((await send(host, 'meeting:pause', {})).ok);
        guest.emit('request-share');
        assert.equal(peer.publicInfo().shareId, null);
        assert.ok((await send(host, 'meeting:resume', {})).ok);
        peer.sendTransport = transport();
      }
      if (action === 'rejoin') {
        guest.emit('leave');
        await connect('guest');
        assert.equal(room.getPeer('guest').canSpeak, false);
        assert.equal(room.getPeer('guest').publicInfo().shareId, null);
      }
    }
    assert.equal(peer.publicInfo().shareId, null, action);
    assert.equal(peer.screenProducer, undefined, action);
    if (action === 'rejoin') break;
    host.emit('approve-speak', target);
    assert.equal((await publish(guest, 'screen', shareId)).error, 'not-authorized');
  }
});

test('failed worker publication consumes approval without affecting the next request', async t => {
  const f = await fixture(t);
  const { host, guest, peer } = f;
  host.emit('approve-speak', target);
  const shareId = approveShare(f);
  peer.sendTransport.produce = async () => { throw Error('worker refused'); };
  assert.equal((await publish(guest, 'screen', shareId)).error, 'worker refused');
  assert.equal(peer.publicInfo().shareId, null);
  peer.sendTransport = transport();
  assert.equal((await publish(guest, 'screen', shareId)).error, 'not-authorized');
  assert.ok((await publish(guest, 'screen', approveShare(f))).ok);
});
