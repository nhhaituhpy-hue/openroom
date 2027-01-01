import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LINKS_MAX, normalizeLink, normalizeLinks } from '../dist/links.js';

test('RP-33 only http(s) addresses are pinned, credentials and other schemes are refused', () => {
  assert.deepEqual(normalizeLink({ url: ' https://example.test/tai-lieu.pdf ', title: ' Tài liệu ' }),
    { title: 'Tài liệu', url: 'https://example.test/tai-lieu.pdf' });
  assert.deepEqual(normalizeLink({ url: 'http://example.test' }), { title: 'example.test', url: 'http://example.test/' });
  for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'ftp://example.test', 'https://user:pw@example.test/', 'https://exa mple.test', 'not a url', '']) {
    assert.equal(normalizeLink({ url: bad }), null, `${bad} is refused`);
  }
  assert.equal(normalizeLink({ url: 'https://example.test/' + 'a'.repeat(500) }), null);
  assert.equal(normalizeLink({ url: 'https://example.test', title: 'x'.repeat(121) }), null);
  assert.equal(normalizeLinks([{ url: 'https://a.test' }, { url: 'https://a.test/' }]), null, 'the same address twice is refused');
  assert.equal(normalizeLinks(Array.from({ length: LINKS_MAX + 1 }, (_, i) => ({ url: `https://x${i}.test` }))), null);
  assert.equal(normalizeLinks([{ url: 'https://a.test' }, { url: 'https://b.test', id: 'keep' }])[1].id, 'keep');
});

test('RP-33 only joined peers receive links, only the host sets them, and nothing fetches the address', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const start = src.indexOf('--- Pinned links (RP-33)');
  const block = src.slice(start, start + 1500);
  assert.ok(block.includes("peer.role !== 'host'"), 'a guest cannot pin');
  assert.ok(block.includes('normalizeLinks(data?.links)'));
  assert.ok(block.includes('sfu.getRoom(roomId)?.listPeers()'), 'only the joined peers of this room, never lobby waiters');
  assert.ok(block.includes("socket.on('links:get'"));
  for (const forbidden of ['fetch(', 'http.get', 'https.get', 'request(', 'undici']) {
    assert.ok(!block.includes(forbidden), `the links block must not call ${forbidden}`);
  }
  const linksSrc = readFileSync(new URL('../src/links.ts', import.meta.url), 'utf8');
  assert.ok(!/\bfetch\s*\(|http\.request|https\.request|from 'undici'|require\('undici'\)/.test(linksSrc), 'the module never requests a URL');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("a.rel = 'noopener noreferrer nofollow'"), 'links open with a safe rel');
  assert.ok(client.includes("a.target = '_blank'"), 'opened by the click, in a new tab');
  assert.ok(client.includes("this.socket.emit('links:get')"), 'requested on setup');
  assert.ok(!/window\.open\(link\.url/.test(client), 'never opened for the user automatically');
});
