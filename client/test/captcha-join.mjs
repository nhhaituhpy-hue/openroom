import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { build } from 'vite';

// Exercise App's actual socket and admission flow; replace only transport, widget and devices.
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
  plugins: [{
    name: 'join-fixture', enforce: 'pre', transform(source, id) {
      if (id.endsWith('/src/main.ts')) return source.replace('new App();', 'export { App };');
      if (id.endsWith('/src/captcha-view.ts')) return 'export const solveCaptcha = (...args) => globalThis.solve(...args);';
    },
    resolveId(id) {
      if (id === 'socket.io-client') return 'test-socket';
      if (id === './toast') return 'test-toast';
    },
    load(id) {
      if (id === 'test-toast') return `export function toast() {} export function updateToast() {}
        export function clearToasts() {} export function dismissToast() {}`;
      if (id === 'test-socket') return 'export const io = () => globalThis.connect();';
    },
  }],
  build: { write: false, lib: { entry: 'src/main.ts', formats: ['es'] } },
});
globalThis.localStorage = { getItem: () => 'en', removeItem() {}, setItem() {} };
const { App } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);

function setup() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { dataset: {}, classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(key, value) { this[key] = String(value); },
      focus() { document.activeElement = this; }, scrollIntoView() {} });
    return nodes.get(id);
  };
  globalThis.document = { querySelector: get };
  globalThis.history = { replaceState() {} };
  globalThis.sessionStorage = { getItem() {}, setItem() {} };
  const pending = Promise.withResolvers();
  const writes = [];
  const socket = Object.assign(new EventEmitter(), { connected: true, timeout() { return this; }, close() {},
    async emitWithAck(event, data) {
      writes.push([event, data]);
      return writes.length === 1 ? { error: 'captcha-required', captcha: {
        id: 'challenge', provider: 'altcha', challenge: { parameters: {} },
      } } : { waiting: true };
    },
  });
  let connects = 0;
  globalThis.connect = () => { connects++; return socket; };
  globalThis.solve = () => pending.promise;
  const app = Object.assign(Object.create(App.prototype), {
    epoch: 0, requests: new Map(), rest: { update() {} }, recordGuard: { now: () => 0 },
    leave() { this.epoch++; }, renderWaiting() {}, bindSignaling() {}, render() {},
    opened: 0, async openMedia() { this.opened++; },
  });
  return { app, pending, writes, socket, connects: () => connects, get };
}

test('challenge precedes host admission and never reaches the reconnect ticket or opens media early', async () => {
  const { app, pending, writes, socket, connects, get } = setup();
  const joined = app.connectAndJoin({ role: 'guest', displayName: 'Guest', inviteCode: 'fixture', guestSession: 'a'.repeat(32) }, true);
  await setImmediate();
  assert.equal(typeof app.cancelWait, 'function');
  assert.equal(app.opened, 0);
  assert.notEqual(document.activeElement, get('#waiting-cancel'));
  pending.resolve('proof');
  await setImmediate();
  assert.equal(connects(), 1);
  assert.equal(writes.length, 2);
  assert.equal(document.activeElement, get('#waiting-cancel'));
  assert.equal(app.opened, 0);
  socket.emit('admission', { ok: true, role: 'guest' });
  await joined;
  assert.equal(app.opened, 1);
  assert.deepEqual(app.ticket, writes[0][1]);
  assert.equal('captchaToken' in app.ticket, false);
  assert.equal('captchaId' in app.ticket, false);
});

test('first guest join includes a tab ID, cancellation restores focus and ignores a late proof', async t => {
  const { app, pending, writes, get } = setup();
  app.inviteCode = 'fixture';
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ valid: true })));
  const joined = app.connectAndJoin({ role: 'guest', displayName: 'Guest', inviteCode: 'fixture' });
  await setImmediate();
  assert.match(writes[0][1].guestSession, /^[0-9a-f]{32}$/);
  app.cancelWait();
  await joined;
  pending.resolve('late');
  await setImmediate();
  assert.equal(writes.length, 1);
  assert.equal(app.opened, 0);
  assert.equal(document.activeElement, get('#guest-join'));
  assert.equal(app.joining, false);
});

test('challenge rejection restores focus and a localized reason that survives language changes', async () => {
  for (const error of ['captcha-failed', 'captcha-unavailable', 'rate-limited', 'entry-paused', 'invalid-invite']) {
    const { app, pending, socket, get } = setup();
    const joined = app.connectAndJoin({ role: 'guest' }, true);
    await setImmediate();
    socket.emitWithAck = async () => ({ error });
    pending.resolve('proof');
    await joined;
    assert.equal(get('#join-error').dataset.i18n, `err.${error}`);
    assert.equal(document.activeElement, get('#guest-join'));
    assert.equal(app.opened, 0);
  }
});

test('HTML and JSON HTTP 429 on invite lookup are temporary, not expired invitations', async t => {
  let body;
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 429 }));
  for (body of ['<html>Too Many Requests</html>', JSON.stringify({error:'rate-limited'})]) {
    const { app, get, connects } = setup();
    app.inviteCode = 'fixture';
    await app.connectAndJoin({ role: 'guest', displayName: 'Guest', inviteCode: 'fixture' });
    assert.equal(connects(), 0);
    assert.equal(get('#join-error').dataset.i18n, 'err.rate-limited');
    assert.equal(app.joining, false);
  }
});

const token = 'ab'.repeat(32);
const privateInputs = ['#activate=' + token, 'https://example.com/home#activate=' + token,
  '/home#ACTIVATE=broken', '#activate', '?invite=ABC#activate=x', '/home%23activate%3Dx', token];

test('guest entry rejects activation material locally before lookup, storage or signaling', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ valid: false }));
  const save = t.mock.method(localStorage, 'setItem');
  const { app, get, connects } = setup();
  get('#guest-name').value = 'Guest';
  for (const value of privateInputs) {
    get('#guest-code').value = value;
    await app.guestJoin();
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(save.mock.callCount(), 0);
    assert.equal(connects(), 0);
    assert.equal(get('#join-error').dataset.i18n, 'err.invalid-invite');
  }
  get('#guest-code').value = ' abc234 ';
  await app.guestJoin();
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), ['/api/invites/ABC234']);
});

test('invite query rejects private links before status, host lookup or automatic guest rejoin', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  for (const value of privateInputs) {
    const { app, get } = setup();
    globalThis.location = { search: '?invite=' + encodeURIComponent(value), hash: '' };
    app.openEntry();
    assert.equal(fetch.mock.callCount(), 0);
    assert.ok(!get('#guest-code').value);
    assert.equal(get('#join-error').dataset.i18n, 'err.invalid-invite');
  }
  const { app, get } = setup();
  for (const [search, hash] of [['?invite=abc234', '#activate=broken'],
    ['?invite=abc234&invite=%23activate%3Dx', ''], ['?invite=abc234', '#ACTIVATE']]) {
    globalThis.location = { search, hash };
    app.openEntry();
    assert.equal(fetch.mock.callCount(), 0);
  }
  globalThis.location = { search: '?invite=abc234', hash: '' };
  app.openEntry();
  assert.equal(get('#guest-code').value, 'ABC234');
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]), ['/api/admin/status', '/api/auth/me']);
});

test('Host loads sign-in options once after a rejected invite is cleared, without an invite lookup', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push([url, location.search]);
    return Response.json({ configured: true, accountLogin: true, oidc: true, otp: false });
  });
  for (const search of ['?invite=bad!', '?invite=A&invite=B', '?invite=%23activate%3Dbroken']) {
    const { app, get } = setup();
    globalThis.location = new URL('https://example.com/' + search);
    history.replaceState = (_, __, path) => { globalThis.location = new URL(path, location); };
    const password = t.mock.method(get('#member-password-fields').classList, 'remove');
    const oidc = t.mock.method(get('#oidc-login').classList, 'remove');
    get('#host-send-otp').classList.replace = () => {};
    app.openEntry();
    assert.equal(location.search, '');
    assert.ok(!get('#guest-code').value);
    app.showTab('guest');
    assert.equal(get('#tab-guest')['aria-pressed'], 'true');
    assert.equal(get('#tab-host')['aria-pressed'], 'false');
    assert.deepEqual(requests, []);
    app.showTab('host');
    app.showTab('guest');
    app.showTab('host');
    assert.equal(get('#tab-host')['aria-pressed'], 'true');
    assert.equal(get('#tab-guest')['aria-pressed'], 'false');
    await setImmediate();
    assert.deepEqual(requests.splice(0), [['/api/admin/status', '']]);
    for (const control of [password, oidc]) assert.deepEqual(control.mock.calls.map(c => c.arguments), [['hidden']]);
  }
});
