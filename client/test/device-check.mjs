import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceCheck } from '../src/device-check.ts';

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
  showModal() { this.open = true; }
  close() { if (!this.open) return; this.open = false; this.dispatch('close'); }
}

const IDS = [
  'device-check-open', 'device-check-dialog', 'device-check-x', 'device-check-done',
  'dc-speaker', 'dc-speaker-status', 'dc-speaker-ask', 'dc-speaker-yes', 'dc-speaker-no',
];

class FakeAudioContext {
  constructor(log) {
    this.log = log;
    this.currentTime = 0;
    this.destination = { name: 'destination' };
    this.closed = false;
    this.oscillators = [];
    this.gains = [];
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
  resume() { return Promise.resolve(); }
  close() { this.closed = true; return Promise.resolve(); }
}

function fixture(overrides = {}) {
  const nodes = new Map(IDS.map((id) => [id, new StubElement(id)]));
  const document = { querySelector: (sel) => nodes.get(sel.replace(/^#/, '')) ?? null };
  const log = [];
  const contexts = [];
  const deps = {
    t: (key) => key,
    createAudioContext: () => { const ctx = new FakeAudioContext(log); contexts.push(ctx); return ctx; },
    ...overrides,
  };
  const check = new DeviceCheck(document, deps);
  return {
    check, nodes, contexts, log,
    el: (id) => nodes.get(id),
    click: (id) => nodes.get(id).dispatch('click'),
  };
}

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
