import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';

import * as protocol from '../src/captcha.ts';

const original = Object.freeze({ role: 'guest', inviteCode: 'sample', displayName: 'Guest', guestSession: 'a'.repeat(32), e2ee: 'check' });
const altcha = { id: 'id1', provider: 'altcha', challenge: { parameters: { algorithm: 'SHA-256' }, signature: 'signed' } };
const turnstile = { id: 'id2', provider: 'turnstile', siteKey: 'public', action: 'openroom_join', cData: 'binding' };
function connection(reply = { waiting: true }) {
  const sent = [];
  return Object.assign(new EventEmitter(), { connected: true, sent,
    timeout() { return this; },
    async emitWithAck(name, body) { sent.push([name, body]); return reply; },
  });
}

test('retry once on the same connection with the exact guest ticket plus transient proof', async () => {
  for (const challenge of [altcha, turnstile]) {
    const socket = connection();
    const result = await protocol.retryChallenge(socket, original, challenge, new AbortController(), async (request, signal) => {
      assert.deepEqual(request, challenge);
      assert.equal(signal.aborted, false);
      return 'fixture';
    });
    assert.deepEqual(result, { waiting: true });
    assert.deepEqual(socket.sent, [['join', { ...original, captchaId: challenge.id, captchaToken: 'fixture' }]]);
    assert.equal('captchaToken' in original, false);
    assert.equal(socket.listenerCount('disconnect'), 0);
  }
});

for (const error of ['cancelled', 'unreachable', 'captcha-expired']) {
  test(`${error} ends pending work and a stale solution cannot retry`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const controller = new AbortController();
    const socket = connection();
    const pending = Promise.withResolvers();
    const result = protocol.retryChallenge(socket, original, altcha, controller, () => pending.promise);
    if (error === 'cancelled') controller.abort('cancelled');
    if (error === 'unreachable') socket.emit('disconnect');
    if (error === 'captcha-expired') t.mock.timers.tick(90_000);
    await setImmediate();
    assert.equal(controller.signal.aborted, true);
    assert.deepEqual(await result, { error });
    pending.resolve('late');
    await setImmediate();
    assert.deepEqual(socket.sent, []);
    assert.equal(socket.listenerCount('disconnect'), 0);
  });
}

test('no remote configuration, alternate URLs or mismatched actions reach the widget', async () => {
  for (const invalid of [null, { ...altcha, challenge: 'https://example.invalid' },
    { ...altcha, challenge: { ...altcha.challenge, configuration: { verifyUrl: 'https://example.invalid' } } },
    { ...turnstile, action: 'other' }, { ...turnstile, siteKey: '<script>' }]) {
    let called = false;
    const result = await protocol.retryChallenge(connection(), original, invalid, new AbortController(), async () => { called = true; });
    assert.deepEqual(result, { error: 'captcha-unavailable' });
    assert.equal(called, false);
  }
});

test('cancel while the proof ack is pending ignores late success', async () => {
  const reply = Promise.withResolvers();
  const socket = connection(reply.promise);
  const controller = new AbortController();
  const result = protocol.retryChallenge(socket, original, altcha, controller, async () => 'token');
  await setImmediate();
  assert.equal(socket.sent.length, 1);
  controller.abort('cancelled');
  reply.resolve({ ok: true });
  assert.deepEqual(await result, { error: 'cancelled' });
});

test('Turnstile uses a clean document and accepts only the active frame’s reply', async () => {
  const { showTurnstile } = await import('../src/captcha-turnstile.ts');
  const frame = { contentWindow: {}, setAttribute(key, value) { this[key] = value; }, remove() { this.removed = true; } };
  const controller = new AbortController();
  globalThis.document = Object.assign(new EventTarget(), { createElement: tag => { assert.equal(tag, 'iframe'); return frame; } });
  globalThis.window = new EventTarget();
  globalThis.history = { replaceState(_state, _unused, path) { assert.equal(path, '/'); globalThis.location = new URL(path, location.origin); } };
  globalThis.location = new URL('https://example.invalid/?invite=sensitive#fragment');
  const mount = { replaceChildren(child) { assert.equal(child, frame); } };
  let language = 'en';
  const result = showTurnstile(mount, turnstile, controller.signal, () => [language, 'Verify']);
  language = 'vi';
  document.dispatchEvent(new Event('openroom:lang'));
  assert.equal(location.href, 'https://example.invalid/');
  delete globalThis.history;
  assert.equal(frame.src, '/verify-guest.html');
  assert.equal(frame.referrerPolicy, 'no-referrer');
  let message;
  frame.contentWindow.postMessage = (...args) => { message = args; };
  frame.onload();
  assert.deepEqual(message, [{ type: 'openroom:render', language: 'vi', sitekey: turnstile.siteKey, cData: turnstile.cData }, location.origin]);
  assert.doesNotMatch(JSON.stringify(message), /sensitive|fragment|invite|guestSession/);
  const reply = (source, origin, token) => window.dispatchEvent(Object.assign(new Event('message'), {
    source, origin, data: { type: 'openroom:turnstile', token },
  }));
  reply({}, 'null', 'foreign');
  reply(frame.contentWindow, 'null', 'wrong origin');
  reply(frame.contentWindow, location.origin, 'correct');
  assert.equal(await result, 'correct');
  controller.abort();
  assert.equal(frame.removed, true);
  delete globalThis.window; delete globalThis.document; delete globalThis.location;
});

test('aborted widgets report cancellation rather than a generic provider error', async () => {
  const controller = new AbortController();
  const pending = protocol.retryChallenge(connection(), original, altcha, controller, (_, signal) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('detached')))));
  controller.abort('cancelled');
  assert.deepEqual(await pending, { error: 'cancelled' });
});

test('a failed or repeated challenge cannot pass through to admission', async () => {
  for (const error of ['captcha-required', 'entry-paused', 'rate-limited', 'captcha-failed', 'captcha-unavailable']) {
    const socket = connection({ error });
    const result = await protocol.retryChallenge(socket, original, altcha, new AbortController(), async () => 'proof');
    assert.deepEqual(result, { error: error === 'captcha-required' ? 'captcha-failed' : error });
    assert.equal(socket.sent.length, 1);
  }
});
