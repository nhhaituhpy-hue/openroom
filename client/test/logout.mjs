// Run with Node 22: node --experimental-strip-types --test test/logout.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
Object.defineProperty(globalThis, 'localStorage', { value: { removeItem() {} }, configurable: true });
const { logoutSession } = await import('../src/api.ts');

for (const all of [false, true]) {
  test(`logout requires HTTP and JSON confirmation before retry succeeds (${all ? 'all devices' : 'this browser'})`, async t => {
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
    for (let i = 0; i < failures; i++) assert.equal(await logoutSession(all), false);
    assert.equal(await logoutSession(all), true);
    for (const { arguments: [path, options] } of fetch.mock.calls) {
      assert.equal(path, all ? '/api/auth/logout-all' : '/api/auth/logout');
      assert.equal(options.method, 'POST');
      assert.equal(options.credentials, 'same-origin');
      assert.deepEqual(options.headers, { 'X-OpenRoom': '1' });
    }
  });
}
