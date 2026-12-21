import test from 'node:test';
import assert from 'node:assert/strict';

import * as protocol from '../src/guest-session.ts';

test('guest joins share a random tab identifier, not a persistent identity', () => {
  assert.equal(typeof protocol.guestSession, 'function');
  const store = new Map();
  globalThis.sessionStorage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
  const id = protocol.guestSession();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(protocol.guestSession(), id);
  assert.deepEqual([...store.values()], [id]);
  store.clear();
  assert.notEqual(protocol.guestSession(), id);
  globalThis.sessionStorage = { getItem() { throw new Error('blocked'); } };
  const fallback = protocol.guestSession();
  assert.match(fallback, /^[0-9a-f]{32}$/);
  assert.equal(protocol.guestSession(), fallback);
  delete globalThis.sessionStorage;
});
