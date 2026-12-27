import assert from 'node:assert/strict';
import test from 'node:test';
import { AudioLossMeter, ConnectionQuality, audioSources, readRttMs, statList } from '../src/connection-quality.ts';

const pair = (over = {}) => ({ type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.042, ...over });
const transport = (stats) => ({ getStats: async () => stats });

test('RP-06 RTT comes from the nominated candidate pair and is never invented', () => {
  assert.equal(readRttMs([pair()]), 42);
  assert.equal(readRttMs([pair({ currentRoundTripTime: 0.0004 })]), 0, 'a real sub-millisecond sample rounds to 0');
  assert.equal(readRttMs([pair({ nominated: false, selected: true, currentRoundTripTime: 0.125 })]), 125);
  assert.equal(readRttMs([
    pair({ nominated: false, selected: false, currentRoundTripTime: 0.5 }),
    pair({ nominated: true, currentRoundTripTime: 0.03 }),
  ]), 30, 'only the pair in use counts');

  assert.equal(readRttMs([]), null, 'no pairs, no number');
  assert.equal(readRttMs(null), null);
  assert.equal(readRttMs([pair({ currentRoundTripTime: undefined })]), null, 'a missing sample is not 0 ms');
  assert.equal(readRttMs([pair({ currentRoundTripTime: Number.NaN })]), null);
  assert.equal(readRttMs([pair({ currentRoundTripTime: -1 })]), null);
  assert.equal(readRttMs([pair({ state: 'in-progress', nominated: false, selected: false })]), null, 'a pair that has not succeeded');
  assert.equal(readRttMs([
    pair({ nominated: false, selected: false, currentRoundTripTime: 0.1 }),
    pair({ nominated: false, selected: false, currentRoundTripTime: 0.2 }),
  ]), null, 'two unselected pairs are ambiguous');
  assert.equal(readRttMs([pair({ nominated: false, selected: false, currentRoundTripTime: 0.09 })]), 90,
    'a single succeeded pair is the only candidate');

  // RTCStatsReport behaves like a Map with forEach.
  const report = new Map([['p1', pair({ currentRoundTripTime: 0.064 })]]);
  assert.equal(readRttMs(report), 64);
  assert.equal(statList(report).length, 1);
  assert.deepEqual(statList(undefined), []);
});

test('RP-06 the sampler reports nothing until a transport answers, then samples on its interval', async () => {
  const samples = [];
  const timers = [];
  let current = null;
  const quality = new ConnectionQuality({
    getTransport: () => current,
    onSample: (s) => samples.push(s),
    setInterval: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => { timer.cleared = true; },
  });
  assert.deepEqual(quality.sample, { rttMs: null, lossPercent: null });

  quality.start();
  await new Promise((r) => setImmediate(r));
  assert.equal(samples.length, 0, 'no transport, no number is reported yet');
  assert.equal(quality.sample.rttMs, null);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 2000);

  current = transport([pair({ currentRoundTripTime: 0.05 })]);
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: null });

  current = transport([pair({ currentRoundTripTime: 0.08 })]);
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 80, lossPercent: null });

  quality.stop();
  assert.equal(timers[0].cleared, true);
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null }, 'leaving the call clears the panel');
});

test('RP-06 switching transports clears the old number before any new sample', async () => {
  const samples = [];
  const timers = [];
  let current = transport([pair({ currentRoundTripTime: 0.04 })]);
  const quality = new ConnectionQuality({
    getTransport: () => current,
    onSample: (s) => samples.push(s),
    setInterval: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => { timer.cleared = true; },
  });
  quality.start();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 40, lossPercent: null });

  // Reconnect: a new transport whose first stats call is still pending.
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  current = { getStats: () => pending };
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null }, 'the previous connection’s 40 ms is gone at once');

  release([pair({ currentRoundTripTime: 0.11 })]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 110, lossPercent: null });
});

test('RP-06 latency falls back to the send transport while nothing is being received', async () => {
  const samples = [];
  const timers = [];
  let recv = transport([{ type: 'peer-connection', id: 'P' }]); // a transport that receives nothing yet
  let send = transport([pair({ currentRoundTripTime: 0.03 })]);
  const quality = new ConnectionQuality({
    getTransport: () => recv,
    getSendTransport: () => send,
    onSample: (s) => samples.push(s),
    setInterval: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => { timer.cleared = true; },
  });
  quality.start();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 30, lossPercent: null }, 'a publishing host still sees a number');

  // Receiving starts: the receive transport's own pair wins.
  recv = transport([pair({ currentRoundTripTime: 0.05 })]);
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: null });

  // A replaced send transport clears the old value before the next sample.
  const before = samples.length;
  send = transport([pair({ currentRoundTripTime: 0.08 })]);
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples[before], { rttMs: null, lossPercent: null }, 'the replaced connection’s number is cleared first');
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: null });

  // Neither transport has a sample: no number is invented.
  recv = transport([]);
  send = transport([]);
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null });
});

test('RP-06 a late stats result from an old transport is ignored', async () => {
  const samples = [];
  const timers = [];
  let releaseOld;
  const oldStats = new Promise((resolve) => { releaseOld = resolve; });
  const oldTransport = { getStats: () => oldStats };
  const newTransport = transport([pair({ currentRoundTripTime: 0.07 })]);
  let current = oldTransport;
  const quality = new ConnectionQuality({
    getTransport: () => current,
    onSample: (s) => samples.push(s),
    setInterval: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => { timer.cleared = true; },
  });
  quality.start(); // first poll is in flight on the old transport
  await new Promise((r) => setImmediate(r));

  current = newTransport;
  releaseOld([pair({ currentRoundTripTime: 0.9 })]);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null }, 'the old transport’s late 900 ms is ignored');

  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 70, lossPercent: null }, 'the next sample comes from the new transport');

  // A stats call that throws leaves the panel with no number, not a stale one.
  current = { getStats: async () => { throw new Error('closed'); } };
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null }, 'a new transport that fails has no number');
});


// ---- RP-07: audio packet loss ---------------------------------------------

const inbound = (ssrc, received, lost) => ({ type: 'inbound-rtp', kind: 'audio', ssrc, packetsReceived: received, packetsLost: lost });
const video = (ssrc, received, lost) => ({ type: 'inbound-rtp', kind: 'video', ssrc, packetsReceived: received, packetsLost: lost });

test('RP-07 loss is a delta between two samples of the same inbound audio source', () => {
  const meter = new AudioLossMeter();
  assert.equal(meter.sample([inbound(1, 1000, 0)], 't1'), null, 'the first sample is only a baseline');
  assert.equal(meter.sample([inbound(1, 1090, 10)], 't1'), 10, '10 lost of 100 packets is 10 %');
  assert.equal(meter.sample([inbound(1, 1180, 10)], 't1'), 0, '90 more packets with no loss is 0 %');
  assert.equal(meter.sample([inbound(1, 1180, 10)], 't1'), null, 'no packets in the window: unknown, not a good network');
  // Video rows never enter the audio figure.
  assert.equal(meter.sample([inbound(1, 1270, 10), video(9, 500, 300)], 't1'), 0);
});

test('RP-07 a new speaker is a new source and is never mixed with the old one', () => {
  const meter = new AudioLossMeter();
  meter.sample([inbound(1, 1000, 0)], 't1');
  // The speaker changes: SSRC 2 appears, SSRC 1 disappears. There is no pair yet.
  assert.equal(meter.sample([inbound(2, 400, 50)], 't1'), null);
  assert.equal(meter.sample([inbound(2, 490, 55)], 't1'), 5.3, '90 received and 5 lost is 5.3 % for SSRC 2 alone');
  // Two sources at once are added separately, each from its own baseline.
  assert.equal(meter.sample([inbound(2, 590, 55), inbound(3, 100, 0)], 't1'), 0, 'SSRC 3 has no baseline yet');
  assert.equal(meter.sample([inbound(2, 690, 55), inbound(3, 190, 10)], 't1'), 5, '200 packets, 10 lost across the pair');
  // A counter that restarts is a new baseline, not negative loss.
  assert.equal(meter.sample([inbound(2, 5, 0)], 't1'), null);
});

test('RP-07 a new transport discards every audio baseline', () => {
  const meter = new AudioLossMeter();
  meter.sample([inbound(1, 1000, 0)], 't1');
  assert.equal(meter.sample([inbound(1, 1090, 10)], 't1'), 10);
  assert.equal(meter.sample([inbound(1, 1180, 20)], 't2'), null, 'same SSRC on a new transport is not comparable');
  assert.equal(meter.sample([inbound(1, 1270, 30)], 't2'), 10);
  assert.deepEqual([...audioSources([inbound(4, 1, 2), video(5, 3, 4), { type: 'outbound-rtp', kind: 'audio', ssrc: 6, packetsReceived: 1, packetsLost: 0 }]).keys()], [4]);
  assert.equal(audioSources([{ type: 'inbound-rtp', kind: 'audio' }]).size, 0, 'a row without an SSRC is skipped');
});

test('RP-07 the sampler carries the loss of the current transport and clears it on stop', async () => {
  const samples = [];
  const timers = [];
  let stats = [pair({ currentRoundTripTime: 0.05 }), inbound(7, 100, 0)];
  const current = { getStats: async () => stats };
  const quality = new ConnectionQuality({
    getTransport: () => current,
    onSample: (s) => samples.push(s),
    setInterval: (cb, ms) => {
      const timer = { cb, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearInterval: (timer) => { timer.cleared = true; },
  });
  quality.start();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: null }, 'no delta yet');

  stats = [pair({ currentRoundTripTime: 0.05 }), inbound(7, 190, 10)];
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: 10 });

  // Same transport, no new audio packets: the loss is unknown, not 0 %.
  timers[0].cb();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(samples.at(-1), { rttMs: 50, lossPercent: null });

  quality.stop();
  assert.deepEqual(samples.at(-1), { rttMs: null, lossPercent: null });
});
