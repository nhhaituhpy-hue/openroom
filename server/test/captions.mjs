import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { CaptionSession, captionsAvailable, openaiCaptionProvider } from '../dist/captions.js';

// A fake provider: it counts calls and can be made to hang until aborted.
function fakeProvider(options = {}) {
  const calls = [];
  return {
    calls,
    provider: {
      async transcribe(audio, mime, signal) {
        calls.push({ bytes: audio.byteLength, mime });
        if (options.hang) {
          await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
        }
        if (options.fail) throw new Error('provider');
        return options.text ?? 'xin chào cả lớp';
      },
    },
  };
}

const bytes = (n = 100) => new Uint8Array(n).fill(7);

test('RP-47 no audio reaches the provider before consent, and stopping stops processing', async () => {
  const fake = fakeProvider();
  const s = new CaptionSession(fake.provider);
  // off by default: a chunk from someone who has not agreed is refused and the provider is never called
  assert.equal(s.active, false);
  assert.deepEqual(await s.chunk('p1', bytes(), 'audio/webm'), { ok: false, reason: 'no-consent' });
  assert.equal(fake.calls.length, 0, 'nothing was sent');
  // consent is per speaker and per session
  s.grant('p1');
  assert.equal(s.has('p1'), true);
  assert.equal(s.has('p2'), false);
  assert.deepEqual(await s.chunk('p2', bytes(), 'audio/webm'), { ok: false, reason: 'no-consent' });
  assert.equal(fake.calls.length, 0);
  const ok = await s.chunk('p1', bytes(), 'audio/webm');
  assert.deepEqual(ok, { ok: true, text: 'xin chào cả lớp' });
  assert.equal(fake.calls.length, 1);
  // after stopping, the same speaker is refused again and nothing is sent
  s.revoke('p1');
  assert.equal(s.has('p1'), false);
  assert.deepEqual(await s.chunk('p1', bytes(), 'audio/webm'), { ok: false, reason: 'no-consent' });
  assert.equal(fake.calls.length, 1, 'stopping stopped the sending');
  assert.equal(s.active, false);
});

test('RP-47 stopping aborts the request in flight, and odd input is refused before the provider', async () => {
  const hang = fakeProvider({ hang: true });
  const s = new CaptionSession(hang.provider);
  s.grant('p1');
  const pending = s.chunk('p1', bytes(), 'audio/webm');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(hang.calls.length, 1);
  s.revoke('p1'); // the speaker presses stop while the provider is still working
  assert.deepEqual(await pending, { ok: false, reason: 'stopped' });
  assert.equal(s.active, false);

  // a second chunk while one is in flight is dropped, not queued
  const slow = fakeProvider({ hang: true });
  const s2 = new CaptionSession(slow.provider);
  s2.grant('p1');
  const first = s2.chunk('p1', bytes(), 'audio/webm');
  assert.deepEqual(await s2.chunk('p1', bytes(), 'audio/webm'), { ok: false, reason: 'busy' });
  s2.stopAll();
  assert.equal((await first).ok, false);

  // empty, oversized, silent and failing providers never look like captions
  const fake = fakeProvider({ text: '   ' });
  const s3 = new CaptionSession(fake.provider, 10);
  s3.grant('p1');
  assert.deepEqual(await s3.chunk('p1', new Uint8Array(0), 'audio/webm'), { ok: false, reason: 'empty' });
  assert.deepEqual(await s3.chunk('p1', bytes(11), 'audio/webm'), { ok: false, reason: 'too-big' });
  assert.equal(fake.calls.length, 0, 'refusals happen before the provider');
  assert.deepEqual(await s3.chunk('p1', bytes(5), 'audio/webm'), { ok: false, reason: 'silence' });
  const broken = new CaptionSession(fakeProvider({ fail: true }).provider);
  broken.grant('p1');
  assert.deepEqual(await broken.chunk('p1', bytes(), 'audio/webm'), { ok: false, reason: 'failed' });
});

test('RP-47 captions are unavailable unless the administrator enabled AI, and the real provider only speaks to OpenAI', async () => {
  const off = { enabled: false, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 120, language: 'vi', revision: 'r', apiKey: 'sk-' + 'x'.repeat(30) };
  const on = { ...off, enabled: true };
  assert.equal(captionsAvailable(off), false);
  assert.equal(captionsAvailable({ ...on, apiKey: undefined }), false);
  assert.equal(captionsAvailable(on), true);

  const seen = [];
  const request = async (url, options) => {
    seen.push({ url, auth: options.headers.authorization, method: options.method });
    return { ok: true, json: async () => ({ text: 'đoạn phụ đề' }) };
  };
  const provider = openaiCaptionProvider(on, request);
  const text = await provider.transcribe(bytes(20), 'audio/webm', new AbortController().signal);
  assert.equal(text, 'đoạn phụ đề');
  assert.deepEqual(seen, [{ url: 'https://api.openai.com/v1/audio/transcriptions', auth: `Bearer ${on.apiKey}`, method: 'POST' }]);
  // a disabled deployment refuses even if called directly
  await assert.rejects(openaiCaptionProvider(off, request).transcribe(bytes(20), 'audio/webm', new AbortController().signal), { message: 'disabled' });
  assert.equal(seen.length, 1, 'the disabled provider made no request');
});

test('RP-47 the server refuses chunks without consent and stops a speaker who leaves', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('// RP-47: live captions. Off unless'), src.indexOf('const onLeave = (): void => {'));
  assert.ok(block.includes("if (!captionsAvailable(settings)) return null;"), 'no captions unless the administrator enabled AI');
  assert.ok(block.includes("if (!session || !session.has(peer.id)) return ack?.({ error: 'no-consent' })"), 'consent is checked before any audio is handed on');
  assert.ok(block.includes("emit('caption:state', { peerId: peer.id, name: peer.displayName, on: true })"), 'the room is told when someone turns captions on');
  assert.ok(block.includes("emit('caption:text'"), 'text goes back to the room only after a successful transcription');
  assert.ok(src.includes('captionSessions.get(home)?.revoke(peer.id)'), 'leaving the room revokes consent');
  assert.ok(src.includes('captionSessions.get(room.id)?.stopAll()'), 'closing the room stops everything');
});
