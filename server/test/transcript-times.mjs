import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const key = 'sk-' + randomUUID();
const base = { enabled: true, apiKey: key, transcriptionModel: 'whisper-1', summaryModel: 'gpt-5.4-mini', maxMinutes: 5 };
const sample = () => ({ audio: new Uint8Array(32000).fill(9), durationMs: 1000 });
const answer = (text) => Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] });
const invoke = async (parts, settings, request) => {
  const { processSummary } = await import('../dist/openaiSummary.js');
  return processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, settings, sample, request);
};

test('RP-43 the transcript carries [mm:ss] source timestamps from the recognizer segments, offset per recording part', async () => {
  const parts = [
    { part: 1, id: 'a', startedAt: 1_000_000 },
    { part: 2, id: 'b', startedAt: 1_060_000 },
  ];
  const forms = [];
  let transcriptInput = '';
  const out = await invoke(parts, base, async (url, opts) => {
    if (url.endsWith('/audio/transcriptions')) {
      forms.push(opts.body);
      assert.equal(opts.body.get('response_format'), 'verbose_json');
      assert.equal(opts.body.get('timestamp_granularities[]'), 'segment');
      assert.equal(opts.body.get('model'), 'whisper-1');
      return Response.json({
        text: 'Xin chào. Hôm nay học bài 5.',
        segments: [
          { start: 0.4, text: ' Xin chào.' },
          { start: 5.2, text: ' Hôm nay học bài 5.' },
        ],
      });
    }
    const payload = JSON.parse(opts.body);
    transcriptInput = payload.input;
    return answer('Biên bản');
  });
  assert.equal(out, 'Biên bản');
  assert.equal(forms.length, 2);
  // part 1 starts at 0 s, part 2 at 60 s: the second part's lines are shifted
  assert.match(transcriptInput, /\[00:00\] Xin chào\./);
  assert.match(transcriptInput, /\[00:05\] Hôm nay học bài 5\./);
  assert.match(transcriptInput, /\[01:00\] Xin chào\./);
  assert.match(transcriptInput, /\[01:05\] Hôm nay học bài 5\./);
  assert.equal((transcriptInput.match(/\[01:05\]/g) ?? []).length, 1);
});

test('RP-43 no segments, or no part start time, means no timestamps at all — never an invented time', async () => {
  const seen = [];
  const request = async (url, opts) => {
    if (url.endsWith('/audio/transcriptions')) return Response.json({ text: 'chỉ có chữ' });
    seen.push(JSON.parse(opts.body).input);
    return answer('x');
  };
  await invoke([{ part: 1, id: 'a', startedAt: 5 }, { part: 2, id: 'b', startedAt: 65 }], base, request);
  assert.match(seen[0], /chỉ có chữ/);
  assert.doesNotMatch(seen[0], /\[\d\d:\d\d\]/, 'no timestamp without segments');
  // segments present but the parts have no start time: times would be wrong, so they are left out
  const seen2 = [];
  await invoke([{ part: 1, id: 'a' }, { part: 2, id: 'b' }], base, async (url, opts) => {
    if (url.endsWith('/audio/transcriptions')) return Response.json({ text: 'có đoạn', segments: [{ start: 1, text: 'có đoạn' }] });
    seen2.push(JSON.parse(opts.body).input);
    return answer('x');
  });
  assert.doesNotMatch(seen2[0], /\[\d\d:\d\d\]/, 'no offset, no timestamp');
});

test('RP-43 only whisper-1 is asked for verbose_json; another hosted model keeps the plain form', async () => {
  const keys = [];
  const settings = { ...base, transcriptionModel: 'gpt-transcribe' };
  await invoke([{ part: 1, id: 'a', startedAt: 0 }], settings, async (url, opts) => {
    if (url.endsWith('/audio/transcriptions')) {
      keys.push([...opts.body.keys()].sort());
      return Response.json({ text: 'chữ' });
    }
    return answer('x');
  });
  assert.deepEqual(keys[0], ['file', 'model']);
});

test('RP-43 a local recognizer is still called once, plain, and its own segments are used when it returns them', async () => {
  const settings = { ...base, apiKey: '', localAsrUrl: 'http://127.0.0.1:9000', localLlmUrl: 'http://127.0.0.1:9001' };
  const calls = [];
  let transcript = '';
  const out = await invoke([{ part: 1, id: 'a', startedAt: 0 }, { part: 2, id: 'b', startedAt: 30_000 }], settings, async (url, opts) => {
    calls.push(url);
    if (url === 'http://127.0.0.1:9000/v1/audio/transcriptions') {
      assert.deepEqual([...opts.body.keys()].sort(), ['file', 'model'], 'one plain call to the local recognizer');
      return Response.json({ text: 'bài giảng', segments: [{ start: 2, text: 'bài giảng' }] });
    }
    if (url === 'http://127.0.0.1:9001/v1/chat/completions' || url.includes('127.0.0.1:9001')) {
      transcript = typeof opts.body === 'string' ? opts.body : '';
      return Response.json({ choices: [{ message: { content: 'tóm tắt' } }] });
    }
    throw Error('unexpected ' + url);
  });
  assert.ok(out.length > 0);
  assert.ok(calls.every((u) => u.startsWith('http://127.0.0.1')), 'nothing left the machine');
  assert.ok(calls.filter((u) => u.endsWith('/v1/audio/transcriptions')).length === 2, 'exactly one call per part');
  assert.match(transcript, /\[00:02\] bài giảng/);
  assert.match(transcript, /\[00:32\] bài giảng/);
});
