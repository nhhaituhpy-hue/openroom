import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as sf from '../src/sframe.ts';

const hex = str => new Uint8Array(Buffer.from(str, 'hex'));
test('RFC 9605 Appendix C, AES_128_GCM_SHA256_128', async () => {
  assert.equal(typeof sf.derive, 'function');
  const keys = await sf.derive(hex('000102030405060708090a0b0c0d0e0f'), 0x123n);
  const aad = hex('4945544620534672616d65205747');
  const plain = hex('64726166742d696574662d736672616d652d656e63');
  const encrypted = hex('9901234567b7412c2513a1b66dbb48841bbaf17f598751176ad847681a69c6d0b091c07018ce4adb34eb');
  assert.deepEqual(await sf.seal(keys, 0x4567n, aad, plain), encrypted);
  assert.deepEqual(await sf.open(keys, aad, encrypted), plain);
});
test('out-of-band room key and verification code', async () => {
  const key = sf.generateKey();
  const a = await sf.roomKey(key), b = await sf.roomKey(key);
  assert.equal(a.check, b.check);
  assert.equal(a.code, b.code);
  assert.notEqual(a.check, (await sf.roomKey(sf.generateKey())).check);
  assert.notEqual(a.code, (await sf.roomKey(sf.generateKey())).code);
  await assert.rejects(sf.roomKey('short'));
});

test('authenticated codec prefixes, media binding, replay and reordering', async () => {
  const { base } = await sf.roomKey(sf.generateKey());
  const replay = new Map();
  for (const [source, type, length] of [['mic', '', 1], ['webcam', 'key', 10], ['screen', 'delta', 3]]) {
    const ctx = { base, peer: 'host', source };
    const send = sf.encoder(ctx), receive = sf.decoder(ctx, replay);
    const data = crypto.getRandomValues(new Uint8Array(80));
    const first = await send(data, type), second = await send(data, type);
    assert.deepEqual(first.slice(0, length), data.slice(0, length));
    assert.notDeepEqual(first.slice(length, data.length), data.slice(length));
    for (const index of [0, first.length - 1]) {
      const bad = first.slice(); bad[index] ^= 1;
      await assert.rejects(receive(bad, type));
    }
    await assert.rejects(receive(data, type));
    await assert.rejects(sf.decoder({...ctx, peer: 'other'}, replay)(first, type));
    await assert.rejects(sf.decoder({...ctx, base: new Uint8Array(32)}, replay)(first, type));
    assert.deepEqual(await receive(second, type), data);
    assert.deepEqual(await receive(first, type), data);
    await assert.rejects(sf.decoder(ctx, replay)(first, type));
  }
});
test('empty Opus DTX callbacks are dropped without ending a protected call', async () => {
  const { base } = await sf.roomKey(sf.generateKey());
  const ctx = { base, peer: 'host', source: 'mic' };
  const send = sf.encoder(ctx), receive = sf.decoder(ctx, new Map());
  const empty = new Uint8Array();
  assert.equal(await send(empty, ''), undefined);
  const packet = Uint8Array.of(248, 255, 254);
  assert.deepEqual(await receive(await send(packet, ''), ''), packet);
});
