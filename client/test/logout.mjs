// Run with Node 22: node --experimental-strip-types --test test/logout.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as api from '../src/api.ts';

for (const token of ['', 'fixture']) {
  test(`logout requires HTTP and JSON confirmation before retry succeeds (${token ? 'OTP' : 'cookie'})`, async t => {
    const replies = [
      Response.json({ ok: true }, { status: 503 }),
      Response.json({ ok: false }), Response.json({ ok: 'true' }), Response.json({}),
      new Response('<html>'), new Response(null, { status: 204 }),
      new Error('offline'), Response.json({ ok: true }),
    ];
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    });
    const failures = replies.length - 1;
    for (let i = 0; i < failures; i++) assert.equal(await api.logoutSession(token), false);
    assert.equal(await api.logoutSession(token), true);
    for (const { arguments: [path, options] } of fetch.mock.calls) {
      assert.equal(path, '/api/auth/logout');
      assert.equal(options.method, 'POST');
      assert.deepEqual(options.headers, api.sessionHeaders(token));
    }
  });
}
