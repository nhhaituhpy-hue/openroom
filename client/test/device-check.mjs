import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceCheck, classifyMediaError, levelPercent } from '../src/device-check.ts';

// Exercise the pre-join device check without a browser: stub elements, a fake
// AudioContext and fake media streams. Nothing here joins a room.

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class StubElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.dataset = {};
    this.hidden = false;
    this.open = false;
    this.style = {};
    this.srcObject = null;
    this.muted = false;
    this.playsInline = false;
    this.attributes = {};
    this.listeners = new Map();
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  dispatch(type, event = {}) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  focus() { this.focused = true; }
  play() { return this.playPromise ?? Promise.resolve(); }
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.dispatch('close'); }
}

const IDS = [
  'device-check-open', 'device-check-dialog', 'device-check-x', 'device-check-done',
  'dc-speaker', 'dc-speaker-status', 'dc-speaker-ask', 'dc-speaker-yes', 'dc-speaker-no',
  'dc-mic', 'dc-mic-status', 'dc-mic-meter', 'dc-mic-bar',
  'dc-camera', 'dc-camera-status', 'dc-camera-preview',
  'dc-server', 'dc-server-status',
];

class FakeAudioContext {
  constructor(log) {
    this.log = log;
    this.currentTime = 0;
    this.destination = { name: 'destination' };
    this.closed = false;
    this.oscillators = [];
    this.gains = [];
    this.sources = [];
    this.analysers = [];
  }
  createOscillator() {
    const log = this.log;
    const osc = {
      type: '', frequency: { value: 0 }, onended: null, started: null, stopped: null, disconnected: false,
      connect() {},
      disconnect() { this.disconnected = true; },
      start(t) { this.started = t; log.push('start'); },
      stop(t) { this.stopped = t ?? 0; log.push('stop'); },
    };
    this.oscillators.push(osc);
    return osc;
  }
  createGain() {
    const gain = {
      gain: { value: 0, exponentialRampToValueAtTime() {} },
      connected: [], disconnected: false,
      connect(node) { this.connected.push(node); },
      disconnect() { this.disconnected = true; },
    };
    this.gains.push(gain);
    return gain;
  }
  createMediaStreamSource(stream) {
    const source = {
      stream, connected: [], disconnected: false,
      connect(node) { this.connected.push(node); },
      disconnect() { this.disconnected = true; },
    };
    this.sources.push(source);
    return source;
  }
  createAnalyser() {
    const analyser = {
      fftSize: 2048, connected: [], disconnected: false, samples: null,
      connect(node) { this.connected.push(node); },
      disconnect() { this.disconnected = true; },
      getByteTimeDomainData(array) { if (this.samples) array.set(this.samples.subarray(0, array.length)); },
    };
    this.analysers.push(analyser);
    return analyser;
  }
  resume() { return Promise.resolve(); }
  close() { this.closed = true; return Promise.resolve(); }
}

function fakeTrack(kind) {
  const listeners = new Map();
  return {
    kind, readyState: 'live', stopped: false,
    stop() { if (!this.stopped) { this.stopped = true; this.readyState = 'ended'; } },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    end() {
      this.readyState = 'ended';
      for (const fn of [...(listeners.get('ended') ?? [])]) fn();
    },
  };
}

function fakeStream(...tracks) {
  return {
    tracks,
    getTracks: () => tracks,
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
  };
}

function fakeMedia() {
  const calls = [];
  const waiting = [];
  return {
    calls,
    waiting,
    getUserMedia(constraints) {
      calls.push(constraints);
      return new Promise((resolve, reject) => { waiting.push({ resolve, reject }); });
    },
    grant(stream) {
      const pending = waiting.shift();
      pending.resolve(stream);
      return stream;
    },
    fail(err) {
      const pending = waiting.shift();
      pending.reject(err);
    },
  };
}

function fakeFetch() {
  const calls = [];
  const waiting = [];
  const impl = (url, init) => {
    calls.push({ url, init });
    return new Promise((resolve, reject) => {
      if (init?.signal?.aborted) {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        return;
      }
      init?.signal?.addEventListener?.('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      waiting.push({ resolve, reject });
    });
  };
  impl.calls = calls;
  impl.waiting = waiting;
  impl.respond = (res) => waiting.shift().resolve(res);
  impl.fail = (err) => waiting.shift().reject(err);
  return impl;
}

const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, ...init });

function fixture(overrides = {}) {
  const nodes = new Map(IDS.map((id) => [id, new StubElement(id)]));
  const document = { querySelector: (sel) => nodes.get(sel.replace(/^#/, '')) ?? null };
  const log = [];
  const contexts = [];
  const frames = [];
  const deps = {
    t: (key) => key,
    createAudioContext: () => { const ctx = new FakeAudioContext(log); contexts.push(ctx); return ctx; },
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: (id) => { frames[id - 1] = null; },
    ...overrides,
  };
  const check = new DeviceCheck(document, deps);
  const video = nodes.get('dc-camera-preview');
  let resolvePlay = () => {};
  if (overrides.deferPlay) video.playPromise = new Promise((resolve) => { resolvePlay = resolve; });
  return {
    check, nodes, contexts, log, frames,
    resolvePlay,
    el: (id) => nodes.get(id),
    click: (id) => nodes.get(id).dispatch('click'),
    flushFrames: () => { for (const cb of frames.splice(0)) cb?.(); },
  };
}

// ---- RP-01: speaker -------------------------------------------------------

test('RP-01 the join button opens a modal dialog and Done, the close icon and Esc close it', () => {
  const { check, el, click } = fixture();
  assert.equal(check.isOpen, false);
  click('device-check-open');
  assert.equal(check.isOpen, true);
  assert.equal(el('device-check-dialog').open, true);
  assert.equal(el('dc-speaker').focused, true);

  click('device-check-done');
  assert.equal(check.isOpen, false);
  assert.equal(el('device-check-dialog').open, false);

  click('device-check-open');
  click('device-check-x');
  assert.equal(check.isOpen, false);

  // Esc: the browser closes the dialog itself and fires `close`.
  click('device-check-open');
  el('device-check-dialog').close();
  assert.equal(check.isOpen, false);
});

test('RP-01 a speaker click plays a short tone and asks the listener instead of confirming for them', () => {
  const { el, click, contexts, log } = fixture();
  click('device-check-open');
  click('dc-speaker');

  const ctx = contexts[0];
  assert.ok(ctx, 'an AudioContext was created');
  const osc = ctx.oscillators[0];
  assert.equal(osc.type, 'sine');
  assert.notEqual(osc.started, null, 'the oscillator started');
  assert.notEqual(osc.stopped, null, 'the oscillator stops by itself');
  assert.ok(osc.stopped > osc.started, 'the tone is bounded');
  assert.equal(ctx.gains[0].connected[0], ctx.destination, 'only the test gain reaches the speakers');
  assert.equal(el('dc-speaker-status').dataset.i18n, 'deviceCheck.speaker.playing');
  assert.equal(el('dc-speaker-status').dataset.state, 'busy');
  assert.equal(el('dc-speaker-ask').hidden, true);
  assert.ok(log.includes('start'));

  // The sound ends: nothing is marked ok until the listener answers.
  osc.onended();
  assert.equal(ctx.closed, true, 'the test context is released');
  assert.equal(el('dc-speaker-status').textContent, '');
  assert.equal(el('dc-speaker-ask').hidden, false);

  click('dc-speaker-yes');
  assert.equal(el('dc-speaker-status').dataset.i18n, 'deviceCheck.speaker.ok');
  assert.equal(el('dc-speaker-status').dataset.state, 'ok');
  assert.equal(el('dc-speaker-ask').hidden, true);

  // Asking again and answering "No" gives recovery guidance, not an error state.
  click('dc-speaker');
  contexts[1].oscillators[0].onended();
  click('dc-speaker-no');
  assert.equal(el('dc-speaker-status').dataset.i18n, 'deviceCheck.speaker.fail');
  assert.equal(el('dc-speaker-status').dataset.state, 'warn');
});

test('RP-01 closing while the tone plays stops it, clears feedback and ignores late events', () => {
  const { check, el, click, contexts } = fixture();
  click('device-check-open');
  click('dc-speaker');
  const ctx = contexts[0];
  const osc = ctx.oscillators[0];

  click('device-check-done');
  assert.equal(check.isOpen, false);
  assert.equal(osc.disconnected, true);
  assert.equal(ctx.closed, true);
  assert.equal(el('dc-speaker-status').textContent, '');
  assert.equal(el('dc-speaker-status').dataset.i18n, undefined);
  assert.equal(el('dc-speaker-ask').hidden, true);

  // A late ended event from the closed tone must not reopen the question.
  osc.onended?.();
  assert.equal(el('dc-speaker-status').textContent, '');
  assert.equal(el('dc-speaker-ask').hidden, true);
});

test('RP-01 a browser without Web Audio reports an error and allows another try', () => {
  const { el, click } = fixture({ createAudioContext: null });
  click('device-check-open');
  click('dc-speaker');
  assert.equal(el('dc-speaker-status').dataset.i18n, 'deviceCheck.speaker.error');
  assert.equal(el('dc-speaker-status').dataset.state, 'error');
  assert.equal(el('dc-speaker-ask').hidden, true);
});

test('RP-01 the fallback timer finishes the tone when ended never fires', async () => {
  const { el, click } = fixture({ toneFallbackMs: 5 });
  click('device-check-open');
  click('dc-speaker');
  assert.equal(el('dc-speaker-ask').hidden, true);
  await sleep(25);
  assert.equal(el('dc-speaker-ask').hidden, false);
  assert.equal(el('dc-speaker-status').textContent, '');
});

// ---- RP-02: microphone ----------------------------------------------------

test('RP-02 levelPercent maps silence to 0 and a full swing to 100', () => {
  assert.equal(levelPercent(new Uint8Array(64).fill(128)), 0);
  assert.equal(levelPercent(new Uint8Array(64).map((_, i) => (i % 2 ? 255 : 0))), 100);
  const quiet = new Uint8Array(64).fill(128);
  for (let i = 0; i < 8; i++) quiet[i] = 140;
  const pct = levelPercent(quiet);
  assert.ok(pct > 0 && pct < 15, `quiet input gives a small level, got ${pct}`);
  assert.equal(levelPercent([]), 0);
});

test('RP-02 classifyMediaError separates denied, missing, busy and unsupported', () => {
  assert.equal(classifyMediaError({ name: 'NotAllowedError' }), 'denied');
  assert.equal(classifyMediaError({ name: 'NotFoundError' }), 'missing');
  assert.equal(classifyMediaError({ name: 'NotReadableError' }), 'busy');
  assert.equal(classifyMediaError({ name: 'TypeError' }), 'unsupported');
  assert.equal(classifyMediaError(new Error('boom')), 'other');
  assert.equal(classifyMediaError(null), 'other');
});

test('RP-02 checking the microphone asks only for audio, meters it locally and never plays it back', async () => {
  const media = fakeMedia();
  const { el, click, contexts, flushFrames } = fixture({ media });
  click('device-check-open');
  click('dc-mic');

  assert.deepEqual(media.calls, [{ audio: true }], 'only audio is requested');
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.starting');
  assert.equal(el('dc-mic-status').dataset.state, 'busy');
  assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.stop');
  assert.equal(el('dc-mic').getAttribute('aria-pressed'), 'true');
  assert.equal(el('dc-mic-meter').hidden, true, 'the meter waits for a stream');

  const track = fakeTrack('audio');
  media.grant(fakeStream(track));
  await sleep(0);

  const ctx = contexts[0];
  const source = ctx.sources[0];
  const analyser = ctx.analysers[0];
  assert.ok(ctx && source && analyser, 'a metering graph was built');
  assert.equal(source.stream.getAudioTracks()[0], track);
  assert.deepEqual(source.connected, [analyser], 'the microphone feeds only the analyser');
  assert.equal(analyser.connected.length, 0, 'the analyser is not connected to the speakers');
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.listening');
  assert.equal(el('dc-mic-status').dataset.state, '');
  assert.equal(el('dc-mic-meter').hidden, false);

  // Silence then a loud signal move the meter.
  analyser.samples = new Uint8Array(512).fill(128);
  flushFrames();
  assert.equal(el('dc-mic-meter').getAttribute('aria-valuenow'), '0');
  assert.equal(el('dc-mic-bar').style.width, '0%');

  analyser.samples = new Uint8Array(512).map((_, i) => (i % 2 ? 255 : 0));
  flushFrames();
  assert.equal(el('dc-mic-meter').getAttribute('aria-valuenow'), '100');
  assert.equal(el('dc-mic-bar').style.width, '100%');

  // Clicking again stops the check and releases the device.
  click('dc-mic');
  assert.equal(track.stopped, true);
  assert.equal(ctx.closed, true);
  assert.equal(source.disconnected, true);
  assert.equal(analyser.disconnected, true);
  assert.equal(el('dc-mic-meter').hidden, true);
  assert.equal(el('dc-mic-meter').getAttribute('aria-valuenow'), '0');
  assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.mic.test');
  assert.equal(el('dc-mic').getAttribute('aria-pressed'), 'false');
  assert.equal(el('dc-mic-status').textContent, '');

  // No frame runs after stopping.
  analyser.samples = new Uint8Array(512).fill(255);
  flushFrames();
  assert.equal(el('dc-mic-meter').getAttribute('aria-valuenow'), '0');
});

test('RP-02 permission errors explain the problem and a retry works', async () => {
  const cases = [
    ['NotAllowedError', 'deviceCheck.mic.denied'],
    ['NotFoundError', 'deviceCheck.mic.missing'],
    ['NotReadableError', 'deviceCheck.mic.busy'],
    ['TypeError', 'deviceCheck.mic.unsupported'],
  ];
  for (const [name, key] of cases) {
    const media = fakeMedia();
    const { el, click } = fixture({ media });
    click('device-check-open');
    click('dc-mic');
    media.fail(Object.assign(new Error(name), { name }));
    await sleep(0);
    assert.equal(el('dc-mic-status').dataset.i18n, key, name);
    assert.equal(el('dc-mic-status').dataset.state, 'error', name);
    assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.mic.test', name);
    assert.equal(el('dc-mic-meter').hidden, true, name);

    // A retry after the error opens a fresh request.
    click('dc-mic');
    assert.equal(media.calls.length, 2, name);
    media.grant(fakeStream(fakeTrack('audio')));
    await sleep(0);
    assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.listening', name);
  }
});

test('RP-02 a browser without mediaDevices reports the microphone as unsupported', () => {
  const { el, click } = fixture({ media: null });
  click('device-check-open');
  click('dc-mic');
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.unsupported');
  assert.equal(el('dc-mic-status').dataset.state, 'error');
  assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.mic.test');
});

test('RP-02 a disconnected microphone ends its check and leaves the speaker test usable', async () => {
  const media = fakeMedia();
  const { el, click } = fixture({ media });
  click('device-check-open');
  click('dc-mic');
  const track = fakeTrack('audio');
  media.grant(fakeStream(track));
  await sleep(0);

  track.end();
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.ended');
  assert.equal(el('dc-mic-status').dataset.state, 'warn');
  assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.mic.test');
  assert.equal(el('dc-mic-meter').hidden, true);
  assert.equal(track.stopped, true, 'the ended track is released');

  click('dc-speaker');
  assert.equal(el('dc-speaker-status').dataset.i18n, 'deviceCheck.speaker.playing');
});

test('RP-02 closing while permission is pending stops the late stream and repeats cleanly', async () => {
  const media = fakeMedia();
  const { check, el, click, contexts, flushFrames } = fixture({ media });
  const late = [];
  for (let round = 0; round < 3; round++) {
    click('device-check-open');
    click('dc-mic');
    assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.starting');
    click('device-check-done');
    assert.equal(check.isOpen, false);
    assert.equal(el('dc-mic-status').textContent, '', 'closing clears the pending status');
    assert.equal(el('dc-mic').dataset.i18n, 'deviceCheck.mic.test');
    assert.equal(media.waiting.length, 1, 'the permission prompt is still outstanding');

    const track = fakeTrack('audio');
    late.push(track);
    media.grant(fakeStream(track));
    await sleep(0);
    assert.equal(track.stopped, true, 'a stream granted after closing is stopped at once');
    assert.equal(contexts.length, 0, 'no audio graph is built for a late grant');
    assert.equal(el('dc-mic-meter').hidden, true);
    assert.equal(el('dc-mic-status').textContent, '');
  }

  // A fresh open uses only its own stream; earlier tracks stay stopped.
  click('device-check-open');
  click('dc-mic');
  const fresh = fakeTrack('audio');
  media.grant(fakeStream(fresh));
  await sleep(0);
  assert.equal(contexts.length, 1);
  assert.equal(fresh.stopped, false);
  assert.ok(late.every((t) => t.stopped), 'every late track stays stopped');
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.listening');

  flushFrames();
  click('device-check-done');
  assert.equal(fresh.stopped, true);
  assert.equal(el('dc-mic-meter').hidden, true);
});

// ---- RP-03: camera --------------------------------------------------------

test('RP-03 camera preview asks only for video, shows a muted local preview and stops on close', async () => {
  const media = fakeMedia();
  const { el, click } = fixture({ media });
  click('device-check-open');
  click('dc-camera');

  assert.deepEqual(media.calls, [{ video: true }], 'only video is requested');
  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.starting');
  assert.equal(el('dc-camera-status').dataset.state, 'busy');
  assert.equal(el('dc-camera').dataset.i18n, 'deviceCheck.stop');
  assert.equal(el('dc-camera').getAttribute('aria-pressed'), 'true');
  assert.equal(el('dc-camera-preview').hidden, true, 'the preview waits for a stream');

  const track = fakeTrack('video');
  const stream = fakeStream(track);
  media.grant(stream);
  await sleep(0);
  await sleep(0);

  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.live');
  assert.equal(el('dc-camera-status').dataset.state, '');
  assert.equal(el('dc-camera-preview').hidden, false);
  assert.equal(el('dc-camera-preview').srcObject, stream);
  assert.equal(el('dc-camera-preview').muted, true, 'the preview never plays room audio');
  assert.equal(el('dc-camera-preview').playsInline, true);
  assert.equal(track.stopped, false);

  click('dc-camera');
  assert.equal(track.stopped, true);
  assert.equal(el('dc-camera-preview').hidden, true);
  assert.equal(el('dc-camera-preview').srcObject, null);
  assert.equal(el('dc-camera-status').textContent, '');
  assert.equal(el('dc-camera').dataset.i18n, 'deviceCheck.camera.test');
  assert.equal(el('dc-camera').getAttribute('aria-pressed'), 'false');
});

test('RP-03 camera errors explain the problem and a retry works', async () => {
  const cases = [
    ['NotAllowedError', 'deviceCheck.camera.denied'],
    ['NotFoundError', 'deviceCheck.camera.missing'],
    ['NotReadableError', 'deviceCheck.camera.busy'],
    ['TypeError', 'deviceCheck.camera.unsupported'],
  ];
  for (const [name, key] of cases) {
    const media = fakeMedia();
    const { el, click } = fixture({ media });
    click('device-check-open');
    click('dc-camera');
    media.fail(Object.assign(new Error(name), { name }));
    await sleep(0);
    assert.equal(el('dc-camera-status').dataset.i18n, key, name);
    assert.equal(el('dc-camera-status').dataset.state, 'error', name);
    assert.equal(el('dc-camera').dataset.i18n, 'deviceCheck.camera.test', name);
    assert.equal(el('dc-camera-preview').hidden, true, name);

    click('dc-camera');
    assert.equal(media.calls.length, 2, name);
    media.grant(fakeStream(fakeTrack('video')));
    await sleep(0);
    await sleep(0);
    assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.live', name);
  }
});

test('RP-03 a browser without mediaDevices reports the camera as unsupported', () => {
  const { el, click } = fixture({ media: null });
  click('device-check-open');
  click('dc-camera');
  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.unsupported');
  assert.equal(el('dc-camera-status').dataset.state, 'error');
  assert.equal(el('dc-camera').dataset.i18n, 'deviceCheck.camera.test');
});

test('RP-03 a disconnected camera ends its check without disturbing the microphone check', async () => {
  const media = fakeMedia();
  const { el, click, contexts } = fixture({ media });
  click('device-check-open');
  click('dc-mic');
  const micTrack = fakeTrack('audio');
  media.grant(fakeStream(micTrack));
  await sleep(0);
  click('dc-camera');
  const camTrack = fakeTrack('video');
  media.grant(fakeStream(camTrack));
  await sleep(0);
  await sleep(0);

  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.listening');
  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.live');
  assert.equal(contexts.length, 1, 'the camera does not build an audio graph');

  camTrack.end();
  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.ended');
  assert.equal(el('dc-camera-status').dataset.state, 'warn');
  assert.equal(el('dc-mic-status').dataset.i18n, 'deviceCheck.mic.listening');
  assert.equal(micTrack.stopped, false, 'the microphone check keeps running');
  assert.equal(contexts[0].closed, false);

  // Stopping the microphone does not touch a running camera preview.
  click('dc-mic');
  assert.equal(micTrack.stopped, true);
  click('dc-camera');
  const cam2 = fakeTrack('video');
  media.grant(fakeStream(cam2));
  await sleep(0);
  await sleep(0);
  click('dc-mic');
  const mic2 = fakeTrack('audio');
  media.grant(fakeStream(mic2));
  await sleep(0);
  click('dc-mic');
  assert.equal(mic2.stopped, true);
  assert.equal(cam2.stopped, false, 'stopping the microphone leaves the preview running');
  assert.equal(el('dc-camera-status').dataset.i18n, 'deviceCheck.camera.live');

  click('device-check-done');
  assert.equal(cam2.stopped, true, 'closing releases the preview too');
});

test('RP-03 closing while camera permission is pending stops the late stream and hides the preview', async () => {
  const media = fakeMedia();
  const { check, el, click } = fixture({ media });
  click('device-check-open');
  click('dc-camera');
  click('device-check-done');
  assert.equal(check.isOpen, false);
  assert.equal(el('dc-camera-status').textContent, '');
  assert.equal(el('dc-camera').dataset.i18n, 'deviceCheck.camera.test');

  const track = fakeTrack('video');
  media.grant(fakeStream(track));
  await sleep(0);
  assert.equal(track.stopped, true, 'a camera granted after closing is stopped at once');
  assert.equal(el('dc-camera-preview').hidden, true);
  assert.equal(el('dc-camera-preview').srcObject, null);
  assert.equal(el('dc-camera-status').textContent, '');
});

test('RP-03 closing while the preview is starting releases the stream once play settles', async () => {
  const media = fakeMedia();
  const { check, el, click, resolvePlay } = fixture({ media, deferPlay: true });
  click('device-check-open');
  click('dc-camera');
  const track = fakeTrack('video');
  const stream = fakeStream(track);
  media.grant(stream);
  await sleep(0);
  assert.equal(el('dc-camera-preview').srcObject, stream);
  assert.equal(track.stopped, false, 'still waiting for play()');

  click('device-check-done');
  assert.equal(check.isOpen, false);
  resolvePlay();
  await sleep(0);
  await sleep(0);
  assert.equal(track.stopped, true);
  assert.equal(el('dc-camera-preview').hidden, true);
  assert.equal(el('dc-camera-preview').srcObject, null);
  assert.equal(el('dc-camera-status').textContent, '');
});

// ---- RP-04: server connection ---------------------------------------------

test('RP-04 checking the server asks only /health without credentials and reports a JSON ok', async () => {
  const fetchImpl = fakeFetch();
  const { el, click } = fixture({ fetchImpl });
  click('device-check-open');
  click('dc-server');

  assert.equal(fetchImpl.calls.length, 1);
  const { url, init } = fetchImpl.calls[0];
  assert.equal(url, '/health', 'a same-origin path with no room data');
  assert.equal(init.method, 'GET');
  assert.equal(init.credentials, 'omit', 'the administrator cookie is not sent');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.ok(init.signal, 'a timeout signal is attached');
  assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.checking');
  assert.equal(el('dc-server-status').dataset.state, 'busy');
  assert.equal(el('dc-server').disabled, true);

  fetchImpl.respond(jsonResponse({ ok: true, workers: 1 }));
  await sleep(0);
  assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.ok');
  assert.equal(el('dc-server-status').dataset.state, 'ok');
  assert.equal(el('dc-server').disabled, false);
});

test('RP-04 an HTML page, an error status, a bad body or a network failure all report a failed check', async () => {
  const cases = [
    ['html', (f) => f.respond(new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }))],
    ['status', (f) => f.respond(jsonResponse({ ok: true }, { status: 502 }))],
    ['body', (f) => f.respond(jsonResponse({ ok: false }))],
    ['bad-json', (f) => f.respond(new Response('{', { headers: { 'content-type': 'application/json' } }))],
    ['network', (f) => f.fail(new TypeError('Failed to fetch'))],
  ];
  for (const [name, answer] of cases) {
    const fetchImpl = fakeFetch();
    const { el, click } = fixture({ fetchImpl });
    click('device-check-open');
    click('dc-server');
    answer(fetchImpl);
    await sleep(0);
    assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.fail', name);
    assert.equal(el('dc-server-status').dataset.state, 'error', name);
    assert.equal(el('dc-server').disabled, false, name);

    // A retry after the failure reports success when the server answers properly.
    click('dc-server');
    fetchImpl.respond(jsonResponse({ ok: true }));
    await sleep(0);
    assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.ok', name);
  }
});

test('RP-04 closing aborts a pending server check and ignores a late answer', async () => {
  const fetchImpl = fakeFetch();
  const { check, el, click } = fixture({ fetchImpl });
  click('device-check-open');
  click('dc-server');
  const { init } = fetchImpl.calls[0];
  assert.equal(init.signal.aborted, false);

  click('device-check-done');
  assert.equal(check.isOpen, false);
  assert.equal(init.signal.aborted, true, 'closing aborts the request');
  assert.equal(el('dc-server-status').textContent, '');
  assert.equal(el('dc-server').disabled, false);

  await sleep(0);
  assert.equal(el('dc-server-status').textContent, '', 'a late answer does not reopen the result');
});

test('RP-04 a slow server check times out as a failed check', async () => {
  const fetchImpl = fakeFetch();
  const { el, click } = fixture({ fetchImpl, healthTimeoutMs: 10 });
  click('device-check-open');
  click('dc-server');
  await sleep(40);
  assert.equal(fetchImpl.calls[0].init.signal.aborted, true);
  assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.fail');
  assert.equal(el('dc-server-status').dataset.state, 'error');
  assert.equal(el('dc-server').disabled, false);
});

test('RP-04 a browser without fetch reports a failed check', () => {
  const { el, click } = fixture({ fetchImpl: null });
  click('device-check-open');
  click('dc-server');
  assert.equal(el('dc-server-status').dataset.i18n, 'deviceCheck.server.fail');
  assert.equal(el('dc-server-status').dataset.state, 'error');
});
