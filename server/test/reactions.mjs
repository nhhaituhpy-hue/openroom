import test from 'node:test';
import assert from 'node:assert/strict';
import { REACTION_ICONS, REACTION_INTERVAL_MS, ReactionLimiter, isReactionIcon } from '../dist/reactions.js';

test('RP-18 only the fixed reaction icons are accepted', () => {
  assert.deepEqual([...REACTION_ICONS], ['heart', 'thumb', 'clap', 'laugh', 'wow', 'question']);
  assert.equal(isReactionIcon('heart'), true);
  assert.equal(isReactionIcon('rocket'), false);
  assert.equal(isReactionIcon(''), false);
  assert.equal(isReactionIcon(undefined), false);
  assert.equal(isReactionIcon(42), false);
});

test('RP-18 one connection sends at most one reaction per interval', () => {
  const limiter = new ReactionLimiter();
  const t0 = 1_000_000;
  assert.equal(limiter.allow('a', t0), true);
  assert.equal(limiter.allow('a', t0 + 10), false, 'a second press in the same moment is dropped');
  assert.equal(limiter.allow('a', t0 + REACTION_INTERVAL_MS - 1), false);
  assert.equal(limiter.allow('a', t0 + REACTION_INTERVAL_MS), true, 'allowed again once the interval passes');
  assert.equal(limiter.allow('b', t0 + 10), true, 'another connection is not affected');
  limiter.forget('a');
  assert.equal(limiter.allow('a', t0 + REACTION_INTERVAL_MS + 1), true);
});

test('RP-18 the signalling handler stays out of the raise-hand queue', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const start = src.indexOf("socket.on('reaction:send'");
  assert.ok(start > 0);
  const block = src.slice(start, src.indexOf("socket.on('approve-speak'", start));
  assert.ok(block.includes('reactions.allow(peer.id, now)'));
  assert.ok(block.includes("emit('reaction:show'"));
  for (const banned of ['handRaised', 'announce(', 'hand-raised', 'canSpeak', 'approve-speak']) {
    assert.ok(!block.includes(banned), `reaction handler must not touch ${banned}`);
  }
});
