import { EventEmitter } from 'node:events';
import { setImmediate as flush } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exercise the real signaling handlers, controls and toast stack, without starting
// a device, joining a room or requiring a browser in the Node test suite.
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
  plugins: [{
    name: 'meeting-test', enforce: 'pre', transform(source, id) {
      if (id.endsWith('/src/main.ts')) return source.replace('new App();', 'export { App, initI18n };');
    },
    resolveId(id) { if (id === 'socket.io-client') return 'test-socket'; },
    load(id) { if (id === 'test-socket') return 'export const io = () => globalThis.testSocket;'; },
  }],
  build: {
    write: false, lib: { entry: 'src/main.ts', formats: ['es'] },
    // The test imports a data URL, so it cannot resolve relative chunk URLs.
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
globalThis.localStorage = { getItem: () => 'en', removeItem() {}, setItem() {} };
const { App, initI18n } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);

class Element {
  children = [];
  dataset = {};
  classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  isConnected = true;
  animate() { this.plays = (this.plays ?? 0) + 1; }
  getAttribute(k) { return k === 'data-i18n' ? this.dataset.i18n : this[k]; }
  setAttribute(k, v) { this[k] = v; }
  addEventListener(k, fn) { this['on' + k] = fn; }
  focus() { document.activeElement = this; }
  contains(el) { return el === this || this.children.some(c => c.contains(el)); }
  remove() {
    if (this.contains(document.activeElement)) document.activeElement = null;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.isConnected = false;
  }
  append(...items) { for (const el of items) { el.parent = this; this.children.push(el); } }
  appendChild(el) { this.append(el); }
  prepend(el) { el.parent = this; this.children.unshift(el); }
  replaceChildren() { for (const child of [...this.children]) child.remove(); }
  querySelectorAll(tag) { return this.children.filter(c => c.tag === tag); }
  querySelector(selector) { return this.children.find(c => '.' + c.className === selector); }
  set innerHTML(html) {
    this.replaceChildren();
    for (const match of html.matchAll(/<span class="([^"]+)"/g)) this.append(Object.assign(new Element(), { className: match[1] }));
  }
}

function setup() {
  if (globalThis.document) document.querySelector('#toasts').isConnected = false;
  const nodes = new Map(), events = {}, writes = [];
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  };
  globalThis.document = { querySelector: get, createElement: tag => Object.assign(new Element(), { tag }) };
  const timers = new Set();
  globalThis.window = { setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    matchMedia: () => ({ matches: false }) };
  const expire = () => { for (const fn of [...timers]) fn(); };
  for (const id of ['#waiting-badge', '#hands-badge', '#share-badge']) {
    get(id).innerHTML = '<span class="cue-symbol"></span><span class="cue-count"></span>';
    get(id).classList.contains = key => key === 'notify-badge';
  }
  for (const id of ['#raise-hand-btn', '#share-btn']) get(id).innerHTML = '<span class="cue-symbol"></span><span class="cue-label"></span>';
  get('#mic-btn').innerHTML = '<span class="mic-symbol"></span><span class="mic-halo"></span>';
  get('#leave-btn').previousElementSibling = get('#break-open');
  const pending = Promise.withResolvers();
  const app = Object.assign(Object.create(App.prototype), {
    selfId: 'self', selfRole: 'host', peers: new Map(), requests: new Map(), rest: { paused: false },
    socket: { connected: true, on(k, fn) { events[k] = fn; }, timeout() { return this; },
      emit(...args) { writes.push(args); }, emitWithAck(...args) { writes.push(args); return pending.promise; } },
    render() { this.renderBadges(); },
  });
  app.bindSignaling();
  const add = id => events['waiting:add']({ id, displayName: '<guest>' });
  const remove = id => events['waiting:remove']({ id });
  return { get, app, events, add, remove, writes, pending, expire };
}

test('unrelated arrivals preserve focused controls, pending locks and the original decision', async () => {
  const { get, add, remove, writes, pending, app } = setup();
  add('one');
  const list = get('#waiting-requests');
  const first = list.children[0];
  const [, admit, reject] = first.children;
  reject.focus();
  add('two');
  assert.ok(first === list.children[0], 'kept the original row');
  assert.ok(document.activeElement === reject);
  const decision = admit.onclick();
  remove('two');
  app.renderWaiting(); // language change
  assert.ok(first === list.children[0] && admit.disabled && reject.disabled);
  await reject.onclick();
  assert.deepEqual(writes, [['waiting:decide', { id: 'one', admit: true }]]);
  remove('one');
  pending.resolve({ ok: true });
  await decision;
  await admit.onclick();
  assert.equal(writes.length, 1, 'removed row cannot act again');
});

test('one review action and one bell per burst; expiry, removal and redraw cannot replay it', () => {
  const { get, add, remove, app, writes, expire } = setup();
  const badge = get('#waiting-badge'), stack = get('#toasts');
  const opened = [];
  app.togglePanel = (...args) => opened.push(args);
  get('#chat-input').focus();
  add('a');
  assert.equal(badge.hidden, false);
  assert.ok(document.activeElement === get('#chat-input'));
  const note = stack.children[0];
  const view = note.querySelector('.toast-action');
  view.focus();
  add('b');
  add('b');
  app.renderWaiting();
  assert.equal(stack.children.length, 1);
  assert.ok(note === stack.children[0] && document.activeElement === view);
  assert.match(note.querySelector('.toast-text').textContent, /2 waiting/);
  assert.equal(badge.plays, 1);
  view.onclick();
  assert.deepEqual(opened, [['people-panel', true]]);
  assert.deepEqual(writes, []);
  remove('b');
  app.renderWaiting();
  assert.equal(stack.children.length, 0);
  add('c');
  expire();
  assert.equal(stack.children.length, 0);
  assert.equal(badge.hidden, false);
  remove('c');
  remove('a');
  assert.equal(badge.hidden, true);
  view.onclick();
  assert.equal(opened.length, 1);
});

const guest = { id: 'a', displayName: 'An', role: 'guest', handRaised: false, shareId: null };
test('hand and share cues follow request edges, never stale actions or unrelated peer updates', () => {
  const { app, events, get, writes, expire } = setup();
  const stack = get('#toasts');
  const hands = get('#hands-badge'), screen = get('#share-badge');
  const raised = { ...guest, handRaised: true, handRaisedAt: 12 };
  events.peerJoined(guest);
  events['hand-raised']?.({ peerId: guest.id, displayName: guest.displayName });
  events.peerUpdated(raised);
  events.peerUpdated({ ...raised, hasVideo: true });
  assert.equal(hands.plays, 1);
  assert.equal(stack.children.length, 1);
  const old = stack.children[0].querySelector('.toast-action');
  events.peerUpdated(guest);
  assert.equal(stack.children.length, 0);
  old.onclick();
  assert.deepEqual(writes, []);
  const sharing = { ...guest, canSpeak: true, shareId: 'first', shareApproved: false };
  events.peerUpdated(sharing);
  events.peerUpdated({ ...sharing, hasAudio: true });
  assert.equal(screen.plays, 1);
  assert.equal(hands.hidden, true);
  assert.equal(stack.children[0].dataset.cue, 'share');
  events.peerUpdated({ ...sharing, shareApproved: true });
  assert.equal(stack.children.length, 0);
  assert.equal(screen.hidden, true);
  events.peerUpdated({ ...sharing, shareId: 'next' });
  events.peerLeft('a');
  assert.equal(stack.children.length, 0);
  assert.deepEqual(writes, []);
  expire();
});

test('a grouped hand action stays review-only even if one request remains', () => {
  const { app, events, get, writes } = setup();
  const opened = [];
  app.togglePanel = (...args) => opened.push(args);
  for (const id of ['a', 'b']) {
    events.peerJoined({ ...guest, id });
    events.peerUpdated({ ...guest, id, handRaised: true, handRaisedAt: 12 });
  }
  const stack = get('#toasts');
  assert.equal(stack.children.length, 1);
  const view = stack.children[0].querySelector('.toast-action');
  events.peerLeft('a');
  view.onclick();
  assert.deepEqual(opened, [['people-panel', true]]);
  assert.deepEqual(writes, []);
  events.peerLeft('b');
});

test('guest waves once, can withdraw, and gets a muted microphone halo only on approval', async () => {
  const { app, get, events, writes, expire } = setup();
  Object.assign(app, { selfRole: 'guest', selfId: 'a', screen: { reset() {} },
    recordGuard: { canStart: () => false }, ensureSendTransport: async () => {}, render() { this.renderControls(); } });
  events.peerJoined(guest);
  const hand = get('#raise-hand-btn').querySelector('.cue-symbol');
  const halo = get('#mic-btn').querySelector('.mic-halo');
  app.raiseHand();
  events.peerUpdated({ ...guest, handRaised: true, handRaisedAt: 12 });
  app.renderControls();
  assert.equal(hand?.plays, 1, 'one wave on request');
  app.raiseHand();
  events.peerUpdated(guest);
  assert.deepEqual(writes, [['raise-hand'], ['lower-hand', {}]]);
  assert.equal(halo?.plays, undefined);
  await app.onSpeakApproved();
  await app.onSpeakApproved();
  assert.equal(halo?.plays, 1, 'one approval halo');
  assert.equal(get('#mic-btn')['aria-pressed'], 'false');
  assert.equal(writes.length, 2);
  expire();
});

test('reduced motion preserves the count and review action without playing a cue', () => {
  const { add, remove, get } = setup();
  window.matchMedia = () => ({ matches: true });
  add('a');
  assert.equal(get('#waiting-badge').plays, undefined);
  assert.equal(get('#waiting-badge').querySelector('.cue-count').textContent, '1');
  assert.ok(get('#toasts').children[0].querySelector('.toast-action'));
  remove('a');
});

test('admission check waits for a valid admission, never appears on a wrong key or delays media setup', async () => {
  for (const accepted of [false, true]) {
    const { app, get, events, expire } = setup();
    const waiting = Promise.withResolvers();
    const stack = get('#toasts');
    globalThis.history = { replaceState() {} };
    globalThis.sessionStorage = { setItem() {} };
    globalThis.testSocket = Object.assign(app.socket, {
      once(k, fn) { events[k] = fn; }, off() {}, close() {},
      emitWithAck: async () => ({ waiting: true }),
    });
    let opened = 0;
    Object.assign(app, {
      socket: undefined, epoch: 0, selfRole: 'guest', protectedMedia: { check: 'fixture' },
      rest: { update() {} }, recordGuard: { now: () => 0 }, showJoinError() {}, leave() {},
      openMedia: async () => { opened++; },
    });
    get('#waiting-cancel').focus = () => waiting.resolve();
    const joined = app.connectAndJoin({ role: 'guest' }, true);
    await waiting.promise;
    assert.equal(stack.children.length, 0);
    assert.equal(opened, 0);
    events.admission({ ok: true, role: 'guest', e2ee: accepted ? 'fixture' : 'other' });
    await joined;
    assert.equal(opened, Number(accepted));
    assert.equal(stack.children.filter(n => n.dataset.cue === 'admitted').length, Number(accepted));
    expire();
  }
});

test('a decision failure does not evict the focused review action from a full stack', async () => {
  const { get, events, expire, add, remove, pending } = setup();
  add('first');
  const view = get('#toasts').children[0].querySelector('.toast-action');
  view.focus();
  events.peerJoined(guest);
  events.peerUpdated({ ...guest, handRaised: true, handRaisedAt: 12 });
  events.peerJoined({ ...guest, id: 'b' });
  events.peerUpdated({ ...guest, id: 'b', shareId: 'screen', canSpeak: true });
  const [, admit, reject] = get('#waiting-requests').children[0].children;
  const decision = reject.onclick();
  pending.reject(Error('offline'));
  await decision;
  assert.ok(!admit.disabled && !reject.disabled);
  assert.ok(document.activeElement === view, 'keeps focus on the admission action');
  remove('first');
  expire();
});

test('missing Web Animations support cannot block admission or request review', () => {
  const { get, add, remove } = setup();
  get('#waiting-badge').animate = undefined;
  add('a');
  assert.equal(get('#waiting-badge').hidden, false);
  remove('a');
});

test('changing language updates the approval in place without replaying it', async () => {
  const { app, get, expire } = setup();
  const toggle = new Element();
  document.documentElement = {};
  document.querySelectorAll = selector => {
    if (selector === '[data-lang-toggle]') return [toggle];
    if (selector === '[data-i18n]') return get('#toasts').children.flatMap(n => n.children.filter(c => c.dataset.i18n));
    return [];
  };
  document.dispatchEvent = () => {};
  initI18n();
  Object.assign(app, { selfRole: 'guest', screen: {}, recordGuard: { canStart: () => false },
    ensureSendTransport: async () => {} });
  await app.onSpeakApproved();
  const note = get('#toasts').children[0];
  toggle.onclick();
  app.renderControls();
  assert.ok(note === get('#toasts').children[0]);
  assert.match(note.querySelector('.toast-text').textContent, /Đã được duyệt/);
  assert.equal(get('#mic-btn').querySelector('.mic-halo').plays, 1);
  toggle.onclick();
  expire();
});

test('entry pause clears admission prompts only, rejects late arrivals and ignores older states', () => {
  const { app, get, add, events } = setup();
  add('waiting');
  assert.equal(get('#waiting-badge').hidden, false);
  assert.equal(typeof events['entry:state'], 'function');
  events['entry:state']({ paused: true, revision: 1 });
  assert.equal(get('#waiting-badge').hidden, true);
  assert.equal(get('#waiting-requests').children.length, 0);
  assert.equal(get('#toasts').children.length, 0);
  assert.equal(get('#pause-entry')['aria-pressed'], 'true');
  events['entry:state']({ paused: false, revision: 0 });
  add('stale');
  assert.equal(app.requests.size, 0);
  assert.equal(get('#toasts').children.length, 0);
  events['entry:state']({ paused: false, revision: 2 });
  assert.equal(get('#pause-entry')['aria-pressed'], 'false');
  add('new');
  assert.deepEqual([...app.requests.keys()], ['new']);
});

test('protection alert is aggregated, scoped to hosts and quiet during an admission pause', () => {
  const { app, get, events } = setup();
  app.entry = { paused: false, revision: 0 };
  assert.equal(typeof events['protection:state'], 'function');
  events['protection:state']({ active: true, revision: 1, allowed: true });
  assert.equal(get('#protect-room')['aria-pressed'], 'true');
  events['protection:state']({ active: false, revision: 2, allowed: false, unavailable: true });
  assert.match(get('#protect-help').textContent, /unavailable|Không thể xác minh/);
  events['protection:state']({ active: true, revision: 3, allowed: true });
  events['protection:alert']({ count: 4 });
  events['protection:alert']({ count: 7 });
  assert.equal(get('#toasts').children.length, 1);
  events['entry:state']({ paused: true, revision: 1 });
  events['protection:alert']({ count: 9 });
  assert.equal(get('#toasts').children.length, 0);
  events['protection:state']({ active: false, revision: 0, allowed: true });
  assert.equal(get('#protect-room')['aria-pressed'], 'true');
});

test('compact speaker dock keeps Leave beside the camera, restoring tab order and focus on rotation', () => {
  const { app, get } = setup();
  const leave = get('#leave-btn'), camera = get('#cam-btn'), end = get('#break-open');
  let moves = 0;
  for (const item of [camera, end]) item.after = el => {
    moves++;
    assert.equal(el, leave);
    el.previousElementSibling = item;
    if (document.activeElement === el) document.activeElement = null;
  };
  Object.assign(app, { selfRole: 'guest', selfCanSpeak: true, narrowDock: true });
  camera.focus();
  app.placeLeaveButton();
  assert.equal(leave.previousElementSibling, camera);
  assert.equal(document.activeElement, camera);
  app.placeLeaveButton();
  assert.equal(moves, 1);
  leave.focus();
  app.narrowDock = false;
  app.placeLeaveButton();
  assert.equal(leave.previousElementSibling, end);
  assert.equal(document.activeElement, leave);
  app.narrowDock = true;
  app.placeLeaveButton();
  app.selfCanSpeak = false;
  app.placeLeaveButton();
  assert.equal(leave.previousElementSibling, end);
  Object.assign(app, { selfRole: 'host', selfCanSpeak: true });
  app.placeLeaveButton();
  assert.equal(leave.previousElementSibling, end);
});

function mediaFixture() {
  const { app, writes, pending, events } = setup();
  let rejoined = 0;
  const transport = Object.assign(new EventEmitter(), {
    observer: new EventEmitter(), closed: false, id: 'own', connectionState: 'new',
    restartIce: async data => { transport.restarts.push(data); }, restarts: [],
    change(state) { this.connectionState = state; this.emit('connectionstatechange', state); },
    close() { this.closed = true; this.observer.emit('close'); },
  });
  Object.assign(app, { selfRole: 'guest', selfCanSpeak: true, epoch: 7, speakEpoch: 3,
    reconnect() { rejoined++; }, device: { createSendTransport: () => transport, createRecvTransport: () => transport },
  });
  const emit = app.socket.emit;
  app.socket.emit = (name, data, cb) => {
    if (name === 'createTransport') cb(null, { id: 'own', ok: true });
    else emit(name, data, cb);
  };
  return { app, transport, writes, pending, events, rejoined: () => rejoined };
}

test('one bad send path does not drop an admitted guest or the working receiver', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  const receiver = app.recvTransport = { closed: false };
  const mic = app.micProducer = { paused: true };
  await app.createTransport('send');
  transport.change('failed');
  transport.change('failed');
  await flush();
  assert.equal(rejoined(), 0, 'a media fault must not close signaling or re-enter the lobby');
  assert.deepEqual(writes, [['restartIce', { transportId: 'own' }]]);
  const iceParameters = { usernameFragment: 'new-ufrag', password: crypto.randomUUID() };
  pending.resolve({ ok: true, iceParameters });
  await flush();
  assert.deepEqual(transport.restarts, [{ iceParameters }]);
  transport.change('connected');
  t.mock.timers.tick(60000);
  assert.equal(rejoined(), 0);
  assert.equal(writes.length, 1);
  assert.equal(app.recvTransport, receiver);
  assert.equal(app.micProducer, mic);
  assert.ok(mic.paused && app.selfCanSpeak && !receiver.closed);
});

test('a receive fault is independent of speak permission; a brief disconnect heals on its own', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  app.selfCanSpeak = false;
  await app.createTransport('recv');
  transport.change('disconnected');
  t.mock.timers.tick(3000);
  transport.change('connected');
  t.mock.timers.tick(12000);
  assert.equal(writes.length, 0);
  transport.change('disconnected');
  t.mock.timers.tick(4000);
  assert.deepEqual(writes, [['restartIce', { transportId: 'own' }]]);
  app.epoch++;
  app.rest.paused = true;
  pending.resolve({ ok: true, iceParameters: {} });
  await flush();
  t.mock.timers.tick(60000);
  assert.deepEqual(transport.restarts, []);
  assert.equal(rejoined(), 0);
});

test('closing the meeting cancels recovery even while the server is replying', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  await app.createTransport('send');
  transport.change('failed');
  transport.close();
  pending.resolve({ ok: true, iceParameters: {} });
  await flush();
  t.mock.timers.tick(60000);
  assert.equal(writes.length, 1);
  assert.equal(rejoined(), 0);
  assert.equal(transport.restarts.length, 0);
});

test('an exhausted transport is replaced in the same room, never by joining again', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  const resets = [];
  app.rebuildTransport = async (direction, failed) => resets.push([direction, failed.id]);
  await app.createTransport('send');
  transport.change('failed');
  pending.reject(Error('timed out'));
  await flush();
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(10000); await flush(); }
  assert.equal(rejoined(), 0);
  assert.equal(writes.length, 2);
  assert.deepEqual(resets, [['send', 'own']]);
});


test('long-lived receiver failure permits only one automatic rebuild per outage', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, writes, rejoined } = mediaFixture();
  Object.assign(app, { render() {}, clearReceivedMedia() {} });
  app.socket.emitWithAck = async (name, data) => {
    writes.push([name, data]);
    return name === 'resetMedia' ? { ok: true } : { error: 'ice-restart-failed' };
  };
  const replacement = Object.assign(new EventEmitter(), {
    observer: new EventEmitter(), id: 'replacement', closed: false, connectionState: 'failed',
    close() { this.closed = true; this.observer.emit('close'); },
  });
  await app.createTransport('recv');
  app.device.createRecvTransport = () => replacement;
  transport.change('failed');
  for (let i = 0; i < 4; i++) { await flush(); t.mock.timers.tick(10000); }
  await flush();
  assert.equal(app.recvTransport, replacement);
  replacement.emit('connectionstatechange', 'failed');
  for (let i = 0; i < 4; i++) { await flush(); t.mock.timers.tick(10000); }
  await flush();
  assert.equal(writes.filter(([name]) => name === 'resetMedia').length, 1);
  assert.equal(rejoined(), 0);
});

test('a late sender failure after revocation must not drop a listener or rotate obsolete ICE', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, writes, pending, rejoined } = mediaFixture();
  app.selfCanSpeak = false;
  await app.createTransport('send');
  transport.change('failed');
  pending.resolve({ ok: true, iceParameters: {} });
  await flush();
  assert.equal(writes.filter(([name]) => name === 'restartIce').length, 0);
  assert.equal(rejoined(), 0);
});

test('stale approval failure cannot rejoin a fresh post-break session', async () => {
  const { app, rejoined } = mediaFixture();
  const grant = Promise.withResolvers();
  Object.assign(app, { selfCanSpeak: false, renderControls() {}, render() {}, ensureSendTransport: () => grant.promise });
  const pending = app.onSpeakApproved();
  app.epoch++;
  grant.reject(Error('cancelled'));
  await pending;
  assert.equal(rejoined(), 0);
});

test('post-break transport allocation retries the same request without a new join', async () => {
  const { app, transport, rejoined } = mediaFixture();
  const requests = [];
  app.socket.emit = (event, data, cb) => {
    assert.equal(event, 'createTransport');
    requests.push(data.requestId);
    if (requests.length === 1) cb(Error('lost ack'));
    else cb(null, { ok: true, id: 'own' });
  };
  await app.setupRecvTransport();
  assert.equal(requests.length, 2);
  assert.ok(requests[0] && requests[0] === requests[1]);
  assert.equal(app.recvTransport, transport);
  assert.equal(rejoined(), 0);
});

test('rebuilding a sender releases capture and never reacquires it on a stale acknowledgement', async () => {
  const { app, transport, writes, rejoined, pending } = mediaFixture();
  const receiving = app.recvTransport = {};
  let stops = 0;
  Object.assign(app, { stopCaptions() {}, stopLocalMedia() { stops++; }, render() {} });
  await app.createTransport('send');
  const done = app.rebuildTransport('send', transport);
  assert.ok(transport.closed);
  assert.equal(stops, 1);
  assert.equal(app.recvTransport, receiving);
  app.rest.paused = true;
  app.epoch++;
  pending.resolve({ ok: true });
  await done;
  assert.equal(app.sendTransport, null);
  assert.equal(rejoined(), 0);
  assert.deepEqual(writes, [['resetMedia', { direction: 'send', transportId: 'own' }]]);
});

test('regrant repairs a failed idle sender without starting a device', async () => {
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  Object.assign(app, { render() {}, stopCaptions() {}, stopLocalMedia() {}, renderControls() {} });
  await app.createTransport('send');
  app.selfCanSpeak = false;
  transport.change('failed');
  const fresh = Object.assign(new EventEmitter(), { id: 'new-send', observer: new EventEmitter() });
  app.device.createSendTransport = () => fresh;
  pending.resolve({ ok: true });
  await app.onSpeakApproved();
  assert.ok(transport.closed, 'regrant repairs the stale sender instead of publishing on it');
  assert.equal(app.sendTransport, fresh);
  assert.equal(rejoined(), 0);
  assert.deepEqual(writes.map(([name]) => name), ['resetMedia']);
});

test('pending local ICE operation cannot suspend recovery indefinitely', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, rejoined } = mediaFixture();
  let rebuilds = 0;
  app.rebuildTransport = () => { rebuilds++; };
  transport.restartIce = () => new Promise(() => {});
  await app.createTransport('recv');
  transport.change('failed');
  pending.resolve({ ok: true, iceParameters: {} });
  await flush();
  t.mock.timers.tick(30000);
  await flush();
  assert.equal(rebuilds, 1);
  assert.equal(rejoined(), 0);
});

test('a replayed allocation drains live consumers, not ones already closed', async () => {
  const { app, transport } = mediaFixture();
  const seen = [];
  Object.assign(app, { consumers: new Map(), pendingConsumers: new Set(), remoteAudioTracks: new Map(),
    remoteVideos: new Map(), layerByConsumer: new Map(), visibleVideoWidths: new Map(), render() {} });
  transport.consume = async ({ id }) => { seen.push(id); return { track: {}, close() {} }; };
  let ack;
  app.socket.emit = (_name, _payload, callback) => { ack = callback; };
  const done = app.setupRecvTransport();
  await app.onNewConsumer({ consumerId: 'one', kind: 'video' });
  await app.onNewConsumer({ consumerId: 'two', kind: 'video' });
  app.onConsumerClosed('one');
  app.onConsumerPaused('two', true);
  ack(null, { ok: true, id: 'own' });
  await done;
  assert.deepEqual(seen, ['two']);
  assert.equal(app.remoteVideos.get('two').paused, true);
});

test('a stalled restart past its watchdog deadline cannot mask the next failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { app, transport, pending, writes, rejoined } = mediaFixture();
  const local = Promise.withResolvers();
  const replacements = [];
  app.rebuildTransport = (direction, failed) => replacements.push([direction, failed.id]);
  transport.restartIce = () => local.promise;
  await app.createTransport('send');
  transport.change('failed');
  pending.resolve({ ok: true, iceParameters: {} });
  await flush();
  transport.change('connected');
  t.mock.timers.tick(16000);
  assert.equal(replacements.length, 0, 'no teardown while connected');
  transport.change('failed');
  t.mock.timers.tick(20000);
  await flush();
  assert.deepEqual(replacements, [['send', 'own']], 'the expired restart must not block recovery');
  local.resolve();
  await flush();
  t.mock.timers.tick(60000);
  assert.equal(writes.length, 1);
  assert.equal(replacements.length, 1);
  assert.equal(rejoined(), 0);
});

function playbackFixture(t) {
  const { get, app } = setup();
  class Stream {
    constructor(tracks = []) { this.tracks = [...tracks]; }
    addTrack(track) { this.tracks.push(track); }
    removeTrack(track) { this.tracks = this.tracks.filter(x => x !== track); }
    getTracks() { return this.tracks; }
  }
  const outputs = [];
  function player(el) {
    outputs.push(el);
    return Object.assign(el, { srcObject: null, paused: true, sinkId: '',
      playSinks: [], async play() { this.playSinks.push(this.sinkId); this.paused = false; },
      pause() { this.paused = true; },
      async setSinkId(id) { this.sinkId = id; } });
  }
  player(get('#remote-audio'));
  const prior = { Audio: globalThis.Audio, MediaStream: globalThis.MediaStream };
  globalThis.Audio = class { constructor() { player(this); } };
  globalThis.MediaStream = Stream;
  t.after(() => Object.assign(globalThis, prior));
  Object.assign(app, { consumers: new Map(), pendingConsumers: new Set(), remoteAudioTracks: new Map(),
    remoteAudioStream: new Stream(), outputs: new Map(), blockedOutputs: new Set(),
    remoteVideos: new Map(), layerByConsumer: new Map(),
    visibleVideoWidths: new Map(), speakerId: '', fillSpeakerSelect() {},
    recvTransport: { consume: async ({ id }) => ({ track: { id }, close() {} }) } });
  const receive = async id => { await app.onNewConsumer({ consumerId: id, kind: 'audio' }); await flush(); };
  return { app, outputs, receive, get };
}

test('simultaneous speakers have independent playback and one copy per track for recording', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a'); await receive('b'); await receive('c');
  // A browser may play only the first audio track in each element.
  const voices = () => outputs.filter(o => o.srcObject && !o.paused).map(o => o.srcObject.getTracks()[0].id).sort();
  assert.deepEqual(voices(), ['a', 'b', 'c']);
  assert.deepEqual(app.remoteAudioStream.getTracks().map(t => t.id), ['a', 'b', 'c']);
  app.onConsumerClosed('b');
  app.onConsumerClosed('a');
  assert.deepEqual(voices(), ['c']);
  await receive('d');
  assert.deepEqual(voices(), ['c', 'd']);
  assert.deepEqual(app.remoteAudioStream.getTracks().map(t => t.id), ['c', 'd']);
  app.clearReceivedMedia();
  assert.ok(outputs.every(o => o.paused && o.srcObject === null));
  assert.equal(app.remoteAudioStream.getTracks().length, 0);
});

test('the chosen speaker follows current and future playback without changing the recorder', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a'); await receive('b');
  await app.setSpeaker('headset');
  await receive('c');
  assert.deepEqual(outputs.map(o => o.sinkId), ['headset', 'headset', 'headset']);
  assert.deepEqual(app.remoteAudioStream.getTracks().map(t => t.id), ['a', 'b', 'c']);
  app.clearReceivedMedia();
});

test('a refused partial speaker change keeps all tracks on the prior output', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a'); await receive('b');
  const previous = outputs[1].setSinkId;
  outputs[1].setSinkId = async function(id) {
    if (id === 'unavailable') throw new Error('missing output');
    return previous.call(this, id);
  };
  await app.setSpeaker('unavailable');
  await receive('c');
  assert.ok(outputs.every(el => el.sinkId === '' && !el.paused));
  assert.equal(app.speakerId, '');
  app.clearReceivedMedia();
});

test('autoplay retry starts every blocked voice and ignores one that left', async t => {
  const { app, outputs, get, receive } = playbackFixture(t);
  const first = outputs[0];
  const normal = first.play;
  first.play = async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); };
  await receive('a'); await receive('b');
  assert.ok(first.paused && !outputs[1].paused);
  assert.equal(get('#toasts').children.length, 1, 'one playing voice must not dismiss the prompt');
  first.play = normal;
  app.playRemoteAudio();
  await flush();
  assert.ok(outputs.every(o => !o.paused));
  assert.equal(get('#toasts').children.length, 0);
  app.clearReceivedMedia();
  const late = Promise.withResolvers();
  first.play = () => late.promise;
  await receive('c');
  app.onConsumerClosed('c');
  late.reject(Object.assign(new Error(), { name: 'NotAllowedError' }));
  await flush();
  assert.equal(get('#toasts').children.length, 0);
});

test('a voice joining during speaker selection waits for the right destination', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a');
  const change = Promise.withResolvers();
  outputs[0].setSinkId = async function(id) { await change.promise; this.sinkId = id; };
  const selecting = app.setSpeaker('headset');
  await receive('b');
  assert.ok(outputs[1].paused);
  change.resolve();
  await selecting; await flush();
  assert.ok(outputs.every(el => el.sinkId === 'headset' && !el.paused));
  app.clearReceivedMedia();
});

test('failed routing of a new voice does not interrupt others or leak to the default speaker', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a');
  await app.setSpeaker('private');
  const Player = globalThis.Audio;
  globalThis.Audio = class extends Player {
    constructor() {
      super();
      this.setSinkId = async () => { throw new Error('unavailable'); };
    }
  };
  await receive('b');
  assert.ok(outputs[0].sinkId === 'private' && !outputs[0].paused);
  assert.ok(outputs[1].paused);
  await receive('c');
  assert.ok(outputs[2].paused);
  app.clearReceivedMedia();
});

test('an unsuccessful destination change must not send any sound to a partially switched output', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await receive('a'); await receive('b');
  const states = [];
  outputs[1].setSinkId = async function() {
    states.push(outputs[0].paused);
    throw new Error('blocked');
  };
  await app.setSpeaker('other');
  assert.deepEqual(states, [true]);
  assert.ok(outputs.every(el => !el.paused && el.sinkId === ''));
  app.clearReceivedMedia();
});

test('a voice joining during rollback starts only on the restored speaker', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await app.setSpeaker('headset');
  await receive('a'); await receive('b');
  const restore = Promise.withResolvers();
  outputs[0].setSinkId = async function(id) {
    if (id === 'headset') await restore.promise;
    this.sinkId = id;
  };
  outputs[1].setSinkId = async () => { throw new Error('missing output'); };
  const selecting = app.setSpeaker('other');
  await flush();
  assert.equal(outputs[0].sinkId, 'other');
  await receive('c');
  assert.deepEqual(outputs[2].playSinks, []);
  restore.resolve();
  await selecting; await flush();
  assert.deepEqual(outputs.map(o => o.playSinks), [['headset', 'headset'], ['headset', 'headset'], ['headset']]);
  assert.ok(outputs.every(o => !o.paused && o.sinkId === 'headset'));
  app.clearReceivedMedia();
});

test('one failed rollback stays silent without blocking other voices or retrying forever', async t => {
  const { app, outputs, receive } = playbackFixture(t);
  await app.setSpeaker('headset');
  await receive('a'); await receive('b'); await receive('c');
  const routes = [];
  outputs[0].setSinkId = async function(id) {
    routes.push(id);
    if (id === 'headset') throw new Error('cannot restore');
    this.sinkId = id;
  };
  outputs[2].setSinkId = async () => { throw new Error('cannot switch'); };
  await app.setSpeaker('other'); await flush();
  assert.deepEqual(routes, ['other', 'headset']);
  assert.deepEqual(outputs.map(o => [o.sinkId, o.paused]), [['other', true], ['headset', false], ['headset', false]]);
  assert.deepEqual(outputs[0].playSinks, ['headset']);
  app.clearReceivedMedia();
});

test('the picker matches the queued speaker after a failed switch', async t => {
  const { app, outputs, receive, get } = playbackFixture(t);
  const select = get('#speaker-select');
  select.replaceChildren = (...options) => {
    select.value = (options.find(o => o.selected) ?? options[0])?.value ?? '';
  };
  navigator.mediaDevices = { enumerateDevices: async () =>
    ['desk', 'missing', 'headset'].map(deviceId => ({ kind: 'audiooutput', deviceId })) };
  t.after(() => { delete navigator.mediaDevices; });
  delete app.fillSpeakerSelect; // Exercise the real asynchronous picker refresh.
  await app.setSpeaker('desk');
  await receive('a');
  assert.equal(select.value, 'desk');
  const queued = Promise.withResolvers();
  outputs[0].setSinkId = async function(id) {
    if (id === 'missing') throw new Error('unavailable');
    await queued.promise;
    this.sinkId = id;
  };
  select.value = 'missing';
  const first = app.setSpeaker(select.value);
  select.value = 'headset';
  const next = app.setSpeaker(select.value);
  await flush(); // Let the failure refresh finish while setSinkId is pending.
  assert.ok(outputs[0].paused);
  queued.resolve();
  await Promise.all([first, next]); await flush();
  assert.equal(outputs[0].sinkId, 'headset');
  assert.ok(!outputs[0].paused);
  assert.equal(select.value, outputs[0].sinkId);
  app.clearReceivedMedia();
});

test('the retry prompt follows the last autoplay-blocked voice, not the last consumer', async t => {
  const { app, outputs, receive, get } = playbackFixture(t);
  const stack = get('#toasts');
  const late = Promise.withResolvers();
  outputs[0].play = () => late.promise;
  await receive('gone');
  app.onConsumerClosed('gone');
  const blocked = async () => { throw Object.assign(new Error(), { name: 'NotAllowedError' }); };
  outputs[0].play = blocked;
  await receive('a'); await receive('b'); await receive('playing');
  outputs[1].play = blocked;
  await app.setSpeaker('headset'); await flush();
  assert.ok(outputs[0].paused && outputs[1].paused && !outputs[2].paused);
  assert.equal(stack.children.length, 1);
  app.onConsumerClosed('b');
  late.resolve(); // The primary player has since been reused for blocked voice a.
  await flush();
  assert.equal(stack.children.length, 1, 'a still needs a click');
  app.onConsumerClosed('a');
  assert.ok(!outputs[2].paused);
  assert.equal(stack.children.length, 0);
  app.clearReceivedMedia();
});
