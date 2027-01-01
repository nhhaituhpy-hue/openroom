import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import * as mediasoup from 'mediasoup';
import { Room } from '../dist/sfu/Room.js';
import { Peer } from '../dist/sfu/Peer.js';
import { config, mediaCodecs } from '../dist/config.js';

function fakeProducer(id, mediaType) {
  return {
    id,
    kind: mediaType === 'mic' ? 'audio' : 'video',
    appData: { mediaType },
    closed: false,
    paused: false,
    close() { this.closed = true; },
  };
}

test('mediaCodecs prioritizes VP8 ahead of VP9 for cross-browser simulcast while keeping VP9 and H264', () => {
  const videoMimes = mediaCodecs.filter((c) => c.kind === 'video').map((c) => c.mimeType);
  assert.equal(videoMimes[0], 'video/VP8');
  assert.ok(videoMimes.includes('video/VP9'));
  assert.ok(videoMimes.includes('video/H264'));
});

test('Room starts video consumers paused with thumbnail default layers, audio unpaused, and prioritizes screens', async (t) => {
  t.mock.property(config, 'activeSpeakerVideoCount', 4);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('video-opt');
  room.router = { close() {} };
  t.after(() => room.close());

  const sender = new Peer('sender', 'Sender', 'host');
  const viewer = new Peer('viewer', 'Viewer', 'guest');
  room.addPeer(sender);
  room.addPeer(viewer);

  for (const mediaType of ['mic', 'webcam', 'screen']) {
    const p = fakeProducer(`p-${mediaType}`, mediaType);
    sender.producers.set(p.id, p);
    room.producerPeer.set(p.id, sender.id);
  }
  room.speakerHold.set(sender.id, Date.now() + 10_000);

  const calls = [];
  const priorities = new Map();
  viewer.rtpCapabilities = {};
  viewer.recvTransport = {
    closed: false,
    close() { this.closed = true; },
    async consume(opts) {
      calls.push(opts);
      const consumer = {
        id: `c-${opts.producerId}`,
        producerId: opts.producerId,
        kind: opts.producerId === 'p-mic' ? 'audio' : 'video',
        paused: !!opts.paused,
        producerPaused: false,
        appData: opts.appData ?? {},
        on() {},
        close() { this.closed = true; },
        async setPriority(value) { priorities.set(this.id, value); },
      };
      return consumer;
    },
  };

  room.recompute();
  await tick();

  const byProducer = new Map(calls.map((c) => [c.producerId, c]));
  assert.equal(byProducer.get('p-mic').paused, false, 'audio starts immediately');
  assert.equal(byProducer.get('p-webcam').paused, true, 'webcam starts paused until client attaches');
  assert.deepEqual(byProducer.get('p-webcam').preferredLayers, { spatialLayer: 0, temporalLayer: 2 });
  assert.equal(byProducer.get('p-screen').paused, true, 'screen starts paused until client attaches');
  assert.equal(byProducer.get('p-screen').preferredLayers, undefined);
  assert.equal(priorities.get('c-p-screen'), 3, 'screen consumer receives top BWE priority');
});

test('Room deduplicates concurrent in-flight consume calls and pipelines multiple missing streams', async (t) => {
  t.mock.property(config, 'activeSpeakerVideoCount', 4);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('video-dedupe');
  room.router = { close() {} };
  t.after(() => room.close());

  const s1 = new Peer('s1', 'S1', 'host');
  const s2 = new Peer('s2', 'S2', 'guest');
  s2.canSpeak = true;
  const viewer = new Peer('viewer', 'Viewer', 'guest');
  for (const p of [s1, s2, viewer]) room.addPeer(p);

  for (const p of [s1, s2]) {
    const cam = fakeProducer(`${p.id}-cam`, 'webcam');
    p.producers.set(cam.id, cam);
    room.producerPeer.set(cam.id, p.id);
  }

  const gates = new Map();
  let starts = 0;
  viewer.rtpCapabilities = {};
  viewer.recvTransport = {
    closed: false,
    close() { this.closed = true; },
    consume(opts) {
      starts++;
      const d = Promise.withResolvers();
      gates.set(opts.producerId, () => d.resolve({
        id: `c-${opts.producerId}`,
        producerId: opts.producerId,
        kind: 'video',
        paused: !!opts.paused,
        appData: opts.appData ?? {},
        on() {},
        close() { this.closed = true; },
      }));
      return d.promise;
    },
  };

  room.recompute();
  // Both cameras must start concurrently without waiting on the first one.
  assert.equal(gates.size, 2, 'missing consumers are pipelined in parallel');
  // A second recompute while both consumes are still in flight must not duplicate IPC calls.
  room.recompute();
  room.recompute();
  assert.equal(starts, 2, 'in-flight consumes are deduplicated across recomputes');

  for (const release of gates.values()) release();
  await tick();
  assert.equal(viewer.consumers.size, 2);
});

test('updateStage excludes paused cameras and promotes a newly enabled host camera onto a full stage', (t) => {
  t.mock.property(config, 'activeSpeakerVideoCount', 2);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('video-stage');
  room.router = { close() {} };
  t.after(() => room.close());

  const g1 = new Peer('g1', 'G1', 'guest');
  const g2 = new Peer('g2', 'G2', 'guest');
  const host = new Peer('host', 'Host', 'host');
  g1.joinedAt = 1;
  g2.joinedAt = 2;
  host.joinedAt = 3;
  g1.lastSpokeAt = 10;
  g2.lastSpokeAt = 20;
  for (const p of [g1, g2, host]) room.addPeer(p);

  const g1Cam = fakeProducer('g1-cam', 'webcam');
  const g2Cam = fakeProducer('g2-cam', 'webcam');
  g1.producers.set(g1Cam.id, g1Cam);
  g2.producers.set(g2Cam.id, g2Cam);

  let stage = room.updateStage([]).map((p) => p.id);
  assert.deepEqual(stage, ['g2', 'g1']);

  // Silent host turns camera on while stage is full: replaces longest-silent guest (g1).
  const hostCam = fakeProducer('host-cam', 'webcam');
  host.producers.set(hostCam.id, hostCam);
  stage = room.updateStage([]).map((p) => p.id);
  assert.ok(stage.includes('host'), 'host camera enters full stage');
  assert.ok(stage.includes('g2'), 'more recent guest stays');
  assert.ok(!stage.includes('g1'), 'longest-silent guest yields to host');

  // Pausing host camera frees the slot back to g1.
  hostCam.paused = true;
  stage = room.updateStage([]).map((p) => p.id);
  assert.ok(!stage.includes('host'), 'paused camera leaves stage');
  assert.ok(stage.includes('g1'), 'off-stage active camera fills freed slot');
});

test('signaling pauseConsumer, resumeConsumer, layer priority, async order guard and keyframe throttle', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'or-video-sig-'));
  t.mock.property(config, 'dataDir', dir);
  const { issueSession, revokeSession } = await import('../dist/auth.js');
  const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
  const { store } = await import('../dist/store.js');
  const { createMeeting } = await import('../dist/sessions.js');
  const { logger } = await import('../dist/logger.js');
  t.mock.method(logger, 'info', () => {});

  const roomId = 'vid-sig';
  const inviteCode = 'VIDSIG';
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

  const socket = Object.assign(new EventEmitter(), {
    id: 'viewer1',
    connected: true,
    request: { headers: { cookie: `__Host-openroom=${token}` }, socket: { remoteAddress: '127.0.0.1' } },
    join() {}, leave() {}, use() {}, to: () => io.to(roomId),
    disconnect() { this.connected = false; this.emit('disconnect'); },
  });
  for (const h of io.of('/').listeners('connection')) h(socket);
  const joined = await new Promise((resolve) => socket.emit('join', { roomId, displayName: 'Host', role: 'host' }, resolve));
  assert.equal(joined.ok, true);

  const peer = room.getPeer('viewer1');
  const events = [];
  let layerGate = null;
  const consumer = {
    id: 'c-cam',
    kind: 'video',
    closed: false,
    paused: true,
    appData: { mediaType: 'webcam' },
    async setPreferredLayers(layers) {
      events.push(['layers', layers]);
      if (layerGate) await layerGate.promise;
    },
    async setPriority(p) { events.push(['priority', p]); },
    async resume() { this.paused = false; events.push(['resume']); },
    async pause() { this.paused = true; events.push(['pause']); },
    async requestKeyFrame() { events.push(['keyframe']); },
    close() { this.closed = true; },
  };
  peer.consumers.set(consumer.id, consumer);

  // Resume sets layers and priority before resuming.
  socket.emit('resumeConsumer', { consumerId: 'c-cam', spatialLayer: 2, temporalLayer: 2 });
  await tick();
  assert.deepEqual(events, [
    ['layers', { spatialLayer: 2, temporalLayer: 2 }],
    ['priority', 2],
    ['resume'],
  ]);
  assert.equal(consumer.paused, false);

  // Keyframe requests are rate-limited to prevent keyframe storms.
  events.length = 0;
  socket.emit('requestConsumerKeyframe', { consumerId: 'c-cam' });
  socket.emit('requestConsumerKeyframe', { consumerId: 'c-cam' });
  await tick();
  assert.deepEqual(events, [['keyframe']]);

  // Pause immediately supersedes an in-flight resumeConsumer so consumer stays paused.
  events.length = 0;
  consumer.paused = true;
  layerGate = Promise.withResolvers();
  socket.emit('resumeConsumer', { consumerId: 'c-cam', spatialLayer: 1, temporalLayer: 2 });
  socket.emit('pauseConsumer', { consumerId: 'c-cam' });
  layerGate.resolve();
  layerGate = null;
  await tick();
  await tick();
  assert.equal(consumer.paused, true, 'stale resume cannot override subsequent pause');
  assert.ok(!events.some(([e]) => e === 'resume'));

  // Stale slow setPreferredLayers(0) cannot overwrite newer setPreferredLayers(2) priority.
  events.length = 0;
  const slowZero = Promise.withResolvers();
  consumer.setPreferredLayers = async (layers) => {
    events.push(['layers', layers]);
    if (layers.spatialLayer === 0) await slowZero.promise;
  };
  socket.emit('setPreferredLayers', { consumerId: 'c-cam', spatialLayer: 0, temporalLayer: 2 });
  socket.emit('setPreferredLayers', { consumerId: 'c-cam', spatialLayer: 2, temporalLayer: 2 });
  await tick();
  slowZero.resolve();
  await tick();
  await tick();
  assert.deepEqual(
    events.filter(([kind]) => kind === 'priority'),
    [['priority', 2]],
    'stale setPreferredLayers must not overwrite newer priority',
  );
});

test('Room.recompute() skips unchanged peers via fast-path and invalidates on pause, close or consume error', async (t) => {
  t.mock.property(config, 'activeSpeakerVideoCount', 4);
  t.mock.property(config, 'forwardPolicy', 'active-speakers');
  const room = new Room('video-fastpath');
  room.router = { close() {} };
  t.after(() => room.close());

  const sender = new Peer('sender', 'Sender', 'host');
  const viewer = new Peer('viewer', 'Viewer', 'guest');
  room.addPeer(sender);
  room.addPeer(viewer);

  const cam = fakeProducer('cam-1', 'webcam');
  sender.producers.set(cam.id, cam);
  room.producerPeer.set(cam.id, sender.id);

  let shouldFail = true;
  let consumeCalls = 0;
  let consumerCloseCb = null;
  viewer.rtpCapabilities = {};
  viewer.recvTransport = {
    closed: false,
    close() { this.closed = true; },
    async consume(opts) {
      consumeCalls++;
      if (shouldFail) throw new Error('transient');
      return {
        id: `c-${opts.producerId}-${consumeCalls}`,
        producerId: opts.producerId,
        kind: 'video',
        paused: true,
        producerPaused: false,
        appData: opts.appData ?? {},
        on(ev, cb) { if (ev === '@close') consumerCloseCb = cb; },
        close() { this.closed = true; consumerCloseCb?.(); },
      };
    },
  };

  // First attempt fails: must NOT cache so next recompute retries consume().
  room.recompute();
  await tick();
  assert.equal(consumeCalls, 1);
  shouldFail = false;
  room.recompute();
  await tick();
  assert.equal(consumeCalls, 2);
  assert.equal(viewer.consumers.size, 1);

  // Unchanged recomputes hit appliedForwarding fast-path without reading consumer iteration.
  let valuesScans = 0;
  const origValues = viewer.consumers.values.bind(viewer.consumers);
  viewer.consumers.values = () => { valuesScans++; return origValues(); };
  room.recompute();
  room.recompute();
  await tick();
  assert.equal(valuesScans, 0, 'fast-path skipped scanning peer.consumers');
  assert.equal(consumeCalls, 2);

  // Producer pause invalidates selectionKey and closes the consumer.
  cam.paused = true;
  room.recompute();
  await tick();
  assert.equal(viewer.consumers.size, 0);

  // Producer resume subscribes again.
  cam.paused = false;
  room.recompute();
  await tick();
  assert.equal(viewer.consumers.size, 1);
  assert.equal(consumeCalls, 3);

  // Consumer @close invalidates fast-path so next recompute re-creates it.
  consumerCloseCb();
  assert.equal(viewer.consumers.size, 0);
  room.recompute();
  await tick();
  assert.equal(viewer.consumers.size, 1);
  assert.equal(consumeCalls, 4);
});

test('Room.produce() closes an existing webcam producer on the same peer when a replacement publishes', async (t) => {
  const room = new Room('dup-webcam');
  room.router = { close() {} };
  t.after(() => room.close());

  const host = new Peer('host', 'Host', 'host');
  room.addPeer(host);
  let seq = 0;
  host.sendTransport = {
    id: 'send-1',
    closed: false,
    close() { this.closed = true; },
    async produce({ kind, appData }) {
      const observer = new EventEmitter();
      const prod = {
        id: `prod-${++seq}`,
        kind,
        appData,
        closed: false,
        paused: false,
        observer,
        close() {
          if (this.closed) return;
          this.closed = true;
          observer.emit('close');
        },
      };
      return prod;
    },
  };

  const first = await room.produce(host, 'send-1', 'video', {}, { mediaType: 'webcam' });
  const second = await room.produce(host, 'send-1', 'video', {}, { mediaType: 'webcam' });
  assert.equal(first.closed, true, 'old webcam producer is closed when replaced');
  assert.equal(second.closed, false);
  assert.equal(host.producers.size, 1);
  assert.equal(host.videoProducer.id, second.id);
});

test('real mediasoup worker accepts video keyFrameRequestDelay, maxIncomingBitrate, paused consumer flow and dump fields', async (t) => {
  const worker = await mediasoup.createWorker({ logLevel: 'error' });
  const room = new Room('real-worker');
  await room.init(worker);
  t.after(() => {
    room.close();
    worker.close();
  });

  const origCreate = room.router.createWebRtcTransport.bind(room.router);
  const maxIncomingCalls = [];
  room.router.createWebRtcTransport = async (opts) => {
    const transport = await origCreate(opts);
    const origMax = transport.setMaxIncomingBitrate.bind(transport);
    transport.setMaxIncomingBitrate = async (bitrate) => {
      maxIncomingCalls.push(bitrate);
      return origMax(bitrate);
    };
    return transport;
  };

  const sender = new Peer('sender', 'Sender', 'host');
  const viewer = new Peer('viewer', 'Viewer', 'guest');
  room.addPeer(sender);
  room.addPeer(viewer);

  const sendTransport = await room.createTransport(sender, 'send');
  const recvTransport = await room.createTransport(viewer, 'recv');
  viewer.rtpCapabilities = room.router.rtpCapabilities;
  assert.deepEqual(maxIncomingCalls, [5_000_000], 'send transport caps incoming bitrate');

  const vp8 = room.router.rtpCapabilities.codecs.find((c) => c.mimeType === 'video/VP8');
  assert.ok(vp8);
  const producer = await room.produce(
    sender,
    sendTransport.id,
    'video',
    {
      codecs: [{
        mimeType: vp8.mimeType,
        payloadType: vp8.preferredPayloadType,
        clockRate: vp8.clockRate,
        parameters: vp8.parameters,
        rtcpFeedback: vp8.rtcpFeedback,
      }],
      encodings: [
        { rid: 'r0', ssrc: 1111, scalabilityMode: 'L1T3' },
        { rid: 'r1', ssrc: 2222, scalabilityMode: 'L1T3' },
        { rid: 'r2', ssrc: 3333, scalabilityMode: 'L1T3' },
      ],
    },
    { mediaType: 'webcam' },
  );
  assert.ok(producer.id);
  assert.ok(recvTransport.id);

  room.recompute();
  await new Promise((r) => setTimeout(r, 50));

  const [consumer] = [...viewer.consumers.values()];
  assert.ok(consumer, 'viewer received webcam consumer');
  assert.equal(consumer.paused, true, 'real video consumer starts paused');
  assert.deepEqual(consumer.preferredLayers, { spatialLayer: 0, temporalLayer: 2 });

  const dumpPaused = await room.dump();
  const dumpedViewer = dumpPaused.peers.find((p) => p.id === 'viewer');
  assert.equal(dumpedViewer.consumers.length, 1);
  assert.equal(dumpedViewer.consumers[0].paused, true);
  assert.equal(dumpedViewer.consumers[0].producerPaused, false);
  assert.deepEqual(dumpedViewer.consumers[0].preferredLayers, { spatialLayer: 0, temporalLayer: 2 });
  assert.ok('currentLayers' in dumpedViewer.consumers[0]);
  assert.ok('score' in dumpedViewer.consumers[0]);

  await consumer.setPreferredLayers({ spatialLayer: 2, temporalLayer: 2 });
  await consumer.setPriority(2);
  await consumer.resume();
  assert.equal(consumer.paused, false);
  assert.deepEqual(consumer.preferredLayers, { spatialLayer: 2, temporalLayer: 2 });

  await consumer.pause();
  assert.equal(consumer.paused, true);
});

test('producer stats select inbound RTP, not codec or remote reports, keeping the debug schema', async () => {
  const room = new Room('stats');
  const peer = new Peer('source', 'Source');
  room.addPeer(peer);
  const producer = fakeProducer('mic', 'mic');
  peer.producers.set(producer.id, producer);
  try {
    producer.getStats = async () => [
      { type: 'codec' },
      { type: 'remote-outbound-rtp', bytesSent: 999 },
      { type: 'inbound-rtp', bytesReceived: 123, packetsReceived: 7, recvBitrate: 456 },
    ];
    const received = async () => (await room.dump()).peers[0].producers[0].stats;
    assert.deepEqual(await received(), { type: 'inbound-rtp', byteCount: 123, packetCount: 7, bitrate: 456 });
    producer.getStats = async () => [{ type: 'codec' }];
    assert.equal(await received(), null);
  } finally {
    room.close();
  }
});
