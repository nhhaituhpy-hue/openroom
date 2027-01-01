import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { Room } from '../dist/sfu/Room.js';
import { Peer } from '../dist/sfu/Peer.js';
import { config } from '../dist/config.js';
import { AUDIO_EXPAND_STABLE_MS, adaptiveAudioLimit } from '../dist/sfu/audioPolicy.js';

function fakeProducer(kind, mediaType) {
  return {
    id: `${kind}-${Math.random().toString(36).slice(2)}`,
    kind,
    appData: { mediaType },
    closed: false,
    paused: false,
    close() { this.closed = true; },
  };
}

function setup(t, { policy = 'adaptive', videoCount = 6 } = {}) {
  const previous = {
    audioPolicy: config.audioPolicy,
    forwardPolicy: config.forwardPolicy,
    activeSpeakerAudioCount: config.activeSpeakerAudioCount,
    activeSpeakerVideoCount: config.activeSpeakerVideoCount,
  };
  config.audioPolicy = policy;
  config.forwardPolicy = 'active-speakers';
  config.activeSpeakerAudioCount = 3;
  config.activeSpeakerVideoCount = videoCount;
  const room = new Room('adaptive-test');
  room.router = { close() {} };
  t.after(() => {
    room.close();
    Object.assign(config, previous);
  });
  return room;
}

function addPeer(room, id, { role = 'guest', mic = true, cam = false, canSpeak, level = -10, volumeAt = Date.now(), joinedAt } = {}) {
  const peer = new Peer(id, id, role);
  if (canSpeak !== undefined) peer.canSpeak = canSpeak;
  else if (role === 'guest') peer.canSpeak = true;
  if (mic) {
    const producer = fakeProducer('audio', 'mic');
    peer.producers.set(producer.id, producer);
    room.producerPeer.set(producer.id, peer.id);
  }
  if (cam) {
    const producer = fakeProducer('video', 'webcam');
    peer.producers.set(producer.id, producer);
    room.producerPeer.set(producer.id, peer.id);
  }
  if (joinedAt !== undefined) peer.joinedAt = joinedAt;
  room.addPeer(peer);
  peer.lastAudioLevel = level;
  peer.lastVolumeAt = volumeAt;
  if (level >= config.audioLevelThreshold && volumeAt) {
    room.speakerHold.set(peer.id, volumeAt + config.speakerHoldMs);
  }
  return peer;
}

function selected(room) {
  room.updateAudioLimit();
  return room.selectAudio(room.getSpeakers()).map((peer) => peer.id);
}

test('AUDIO_POLICY defaults to fixed and invalid values are rejected at startup', async () => {
  assert.equal(config.audioPolicy, 'fixed');
  const { execFileSync } = await import('node:child_process');
  assert.throws(() => execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    "process.env.AUDIO_POLICY='bogus'; await import('./dist/config.js')",
  ], { cwd: new URL('..', import.meta.url).pathname, stdio: 'pipe' }), /Invalid AUDIO_POLICY/);
});

test('adaptive tier table covers every boundary', () => {
  assert.equal(adaptiveAudioLimit(1), null);
  assert.equal(adaptiveAudioLimit(10), null);
  assert.equal(adaptiveAudioLimit(11), 6);
  assert.equal(adaptiveAudioLimit(20), 6);
  assert.equal(adaptiveAudioLimit(21), 4);
  assert.equal(adaptiveAudioLimit(50), 4);
  assert.equal(adaptiveAudioLimit(51), 3);
  assert.equal(adaptiveAudioLimit(500), 3);
});

test('adaptive audio forwards every eligible mic in rooms of ten or fewer, even silent ones', (t) => {
  for (const n of [2, 7, 8, 10]) {
    const room = setup(t);
    for (let i = 0; i < n; i++) {
      addPeer(room, `p${i}`, { level: i === 0 ? -127 : -10, volumeAt: i === 0 ? 0 : Date.now() });
    }
    const ids = selected(room);
    assert.equal(ids.length, n, `all ${n} eligible mics are selected`);
    assert.ok(ids.includes('p0'), 'a silent mic is still forwarded in a small room');
  }
});

test('adaptive audio applies the tier cap to speaking guests', (t) => {
  for (const [n, expected] of [[11, 6], [20, 6], [21, 4], [30, 4], [50, 4], [51, 3]]) {
    const room = setup(t);
    for (let i = 0; i < n; i++) addPeer(room, `p${i}`, { level: -10 - i });
    const ids = selected(room);
    assert.equal(ids.length, expected, `N=${n} forwards ${expected} mics`);
  }
});

test('a host with a valid mic always outranks louder guests, even without an audio sample', (t) => {
  const room = setup(t);
  const host = addPeer(room, 'host', { role: 'host', level: -127, volumeAt: 0 });
  for (let i = 0; i < 10; i++) addPeer(room, `g${i}`, { canSpeak: true, level: -5 - i });
  const ids = selected(room);
  assert.equal(ids.length, 6);
  assert.ok(ids.includes('host'), 'silent host is selected before guests');
  assert.equal(ids.filter((id) => id.startsWith('g')).length, 5, 'five guest slots remain');
  assert.ok(host.audioProducer);
});

test('a host loses the reserved slot only when its mic is muted or closed, and returns when eligible', (t) => {
  const room = setup(t);
  const host = addPeer(room, 'host', { role: 'host', level: -10 });
  for (let i = 0; i < 10; i++) addPeer(room, `g${i}`, { canSpeak: true, level: -5 - i });
  assert.ok(selected(room).includes('host'));
  host.audioProducer.paused = true;
  let ids = selected(room);
  assert.ok(!ids.includes('host'));
  assert.equal(ids.length, 6, 'a guest fills the freed slot');
  host.audioProducer.paused = false;
  assert.ok(selected(room).includes('host'));
  host.audioProducer.closed = true;
  ids = selected(room);
  assert.ok(!ids.includes('host'));
  assert.equal(ids.length, 6);
});

test('multiple hosts fill the cap in speaking order then join order, never letting a guest take their slots', (t) => {
  const room = setup(t);
  const hosts = [
    addPeer(room, 'h1', { role: 'host', level: -127, volumeAt: 0, joinedAt: 1 }),
    addPeer(room, 'h2', { role: 'host', level: -10, joinedAt: 2 }),
    addPeer(room, 'h3', { role: 'host', level: -127, volumeAt: 0, joinedAt: 3 }),
    addPeer(room, 'h4', { role: 'host', level: -10, joinedAt: 4 }),
    addPeer(room, 'h5', { role: 'host', level: -127, volumeAt: 0, joinedAt: 5 }),
  ];
  for (let i = 0; i < 20; i++) addPeer(room, `g${i}`, { canSpeak: true, level: -1 });
  const ids = selected(room);
  assert.equal(ids.length, 4);
  assert.ok(ids.every((id) => id.startsWith('h')), 'guests cannot displace hosts');
  assert.deepEqual(ids.slice(0, 2).sort(), ['h2', 'h4'], 'speaking hosts come first');
  assert.ok(ids.includes('h1'), 'remaining host slot follows join order');
});

test('guest slot retention prevents 1 dB flapping and releases on mute, close and silence', (t) => {
  const room = setup(t);
  for (let i = 0; i < 5; i++) addPeer(room, `g${i}`, { canSpeak: true, level: -10 });
  for (let i = 5; i < 21; i++) addPeer(room, `g${i}`, { canSpeak: true, mic: false });
  // Leave no host mic: all four slots go to guests.
  const voices = [...room.peers.values()].filter((p) => p.audioProducer);
  const incumbent = voices[3];
  const challenger = voices[4];
  function frame(level) {
    const now = Date.now();
    for (const p of voices) {
      p.lastVolumeAt = now;
      p.lastAudioLevel = p === incumbent ? -25 : p === challenger ? level : -10;
    }
    const ids = selected(room);
    assert.ok(ids.length <= 4);
    return ids;
  }
  frame(-26);
  let switches = 0;
  let previous = frame(-26).includes(incumbent.id);
  for (let i = 0; i < 20; i++) {
    const current = frame(i % 2 ? -26 : -24).includes(incumbent.id);
    if (current !== previous) switches++;
    previous = current;
  }
  assert.equal(switches, 0);
  assert.ok(frame(-19).includes(challenger.id), 'a clearly louder challenger takes the slot');
  challenger.audioProducer.paused = true;
  assert.ok(frame(-15).includes(incumbent.id), 'muting frees the slot');
  challenger.audioProducer.paused = false;
  incumbent.audioProducer.closed = true;
  assert.ok(frame(-26).includes(challenger.id), 'closed mic cannot keep a slot');
  for (const p of voices) p.lastVolumeAt = 0;
  room.speakerHold.clear();
  room.recompute();
  assert.equal(room.selectAudio(room.getSpeakers()).length, 0, 'no audio retained after silence');
});

test('shrinking is immediate; expanding waits three stable seconds and resets on tier change', (t) => {
  const room = setup(t);
  const peers = [];
  for (let i = 0; i < 10; i++) peers.push(addPeer(room, `p${i}`, { canSpeak: true, level: -10 }));
  const t0 = 1_000_000;
  room.updateAudioLimit(t0);
  assert.equal(room.audioLimit, null, 'ten peers are unlimited');
  addPeer(room, 'p10', { canSpeak: true, level: -10 });
  room.updateAudioLimit(t0 + 1);
  assert.equal(room.audioLimit, 6, 'eleventh peer shrinks immediately');
  room.removePeer('p10');
  room.updateAudioLimit(t0 + 2);
  assert.equal(room.audioLimit, 6, 'expansion is pending');
  room.updateAudioLimit(t0 + 2 + AUDIO_EXPAND_STABLE_MS - 1);
  assert.equal(room.audioLimit, 6, 'one millisecond before the stable window');
  // A new peer count resets the stable window.
  addPeer(room, 'p11', { canSpeak: true, level: -10 });
  room.updateAudioLimit(t0 + 2 + AUDIO_EXPAND_STABLE_MS);
  assert.equal(room.audioLimit, 6, 'tier change cancels the pending expansion');
  room.removePeer('p11');
  room.updateAudioLimit(t0 + 5000);
  assert.equal(room.audioLimit, 6);
  room.updateAudioLimit(t0 + 5000 + AUDIO_EXPAND_STABLE_MS);
  assert.equal(room.audioLimit, null, 'three stable seconds expand the tier');
});

test('a late consumer cannot resurrect a revoked or resized microphone', async (t) => {
  const room = setup(t);
  const sender = addPeer(room, 'sender', { canSpeak: true, level: -10 });
  const viewer = addPeer(room, 'viewer', { role: 'host', mic: false });
  viewer.rtpCapabilities = {};
  const { promise, resolve } = Promise.withResolvers();
  const consumeCalls = [];
  viewer.recvTransport = {
    closed: false,
    consume(opts) {
      consumeCalls.push(opts.producerId);
      return promise;
    },
  };
  room.recompute();
  await tick();
  assert.equal(consumeCalls.length, 1);
  sender.canSpeak = false;
  room.recompute();
  // The consume request resolves only after revocation; it must be discarded.
  resolve({ id: 'late', producerId: sender.audioProducer.id, kind: 'audio', on() {}, close() { this.closed = true; } });
  await tick();
  await tick();
  assert.equal(viewer.consumers.size, 0, 'late consumer was not installed');
});

test('camera stage is unchanged by adaptive audio selection', (t) => {
  const room = setup(t);
  const host = addPeer(room, 'host', { role: 'host', cam: true, level: -127, volumeAt: 0 });
  const guests = Array.from({ length: 8 }, (_, i) => addPeer(room, `g${i}`, { cam: true, level: -10 - i }));
  room.updateStage([]);
  const stage = room.updateStage([]).map((p) => p.id);
  assert.ok(stage.includes(host.id), 'host stays on the camera stage');
  assert.equal(stage.length, config.activeSpeakerVideoCount);
  assert.equal(stage[0], 'host');
  assert.ok(guests.some((g) => stage.includes(g.id)));
});

test('a muted loud microphone cannot take a slot back without fresh speech', async t => {
  const room = setup(t, { policy: 'fixed' });
  const { EventEmitter } = await import('node:events');
  const observer = { addProducer: async () => {}, removeProducer: async () => {} };
  room.audioLevelObserver = room.activeSpeakerObserver = observer;
  for (const id of ['first', 'second', 'third']) addPeer(room, id, { level: -24 });
  const peer = addPeer(room, 'fourth', { mic: false, volumeAt: 0 });
  peer.sendTransport = {
    id: 'sender', close() {},
    produce: async () => ({ ...fakeProducer('audio', 'mic'), observer: new EventEmitter() }),
  };
  const mic = await room.produce(peer, 'sender', 'audio', {}, { mediaType: 'mic' });
  room.onVolumes([{ producer: mic, volume: -10 }]);
  assert.deepEqual(selected(room), ['fourth', 'first', 'second']);
  mic.paused = true;
  mic.observer.emit('pause');
  assert.deepEqual(selected(room), ['first', 'second', 'third']);
  // A queued observer event can arrive after the pause.
  room.onVolumes([{ producer: mic, volume: -9 }]);
  mic.paused = false;
  mic.observer.emit('resume');
  assert.deepEqual(selected(room), ['first', 'second', 'third'], 'do not evict an active speaker on unmute alone');
  room.onVolumes([{ producer: mic, volume: -10 }]);
  assert.deepEqual(selected(room), ['fourth', 'first', 'second']);
  // Revocation closes the old producer. A newly granted microphone must start clean.
  peer.canSpeak = false;
  mic.close();
  mic.observer.emit('close');
  assert.deepEqual(selected(room), ['first', 'second', 'third']);
  peer.canSpeak = true;
  const replacement = await room.produce(peer, 'sender', 'audio', {}, { mediaType: 'mic' });
  assert.deepEqual(selected(room), ['first', 'second', 'third'], 'do not reuse the old mic level');
  room.onVolumes([{ producer: replacement, volume: -8 }]);
  assert.deepEqual(selected(room), ['fourth', 'first', 'second']);
});
