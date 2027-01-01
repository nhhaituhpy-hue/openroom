import test from 'node:test';
import assert from 'node:assert/strict';
import { localSummarize } from '../dist/localLlm.js';
import { processSummary } from '../dist/openaiSummary.js';

const settings = (extra = {}) => ({ enabled: true, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini',
  maxMinutes: 60, language: 'vi', revision: 'r', ...extra });
const chat = (content) => Response.json({ choices: [{ message: { role: 'assistant', content } }] });
const parts = [{ part: 1, roomName: 'phong-bi-mat', id: 'id-khong-gui', driveId: 'drive-khong-gui' }];
const extract = async () => ({ audio: new Uint8Array(32000).fill(9), durationMs: 1000 });

test('RP-50 the local model receives only text, only at a local address, and a failure is not sent onward', async () => {
  const s = settings({ localLlmUrl: 'http://127.0.0.1:11434', localLlmModel: 'qwen2.5:7b' });
  const seen = [];
  const out = await localSummarize(s, 'Write a concise lesson summary.', 'bài học hôm nay', new AbortController().signal,
    { request: async (url, options) => { seen.push({ url, options, body: JSON.parse(options.body) }); return chat('  Tổng kết  '); } });
  assert.equal(out, 'Tổng kết');
  assert.equal(seen[0].url, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.equal(seen[0].options.headers.authorization, undefined, 'no credential leaves for the local machine');
  assert.equal(seen[0].options.redirect, 'error');
  assert.equal(seen[0].body.model, 'qwen2.5:7b');
  assert.equal(seen[0].body.stream, false);
  assert.deepEqual(seen[0].body.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(seen[0].body.messages[1].content, 'bài học hôm nay');
  // a public address is refused before any request
  const refused = [];
  await assert.rejects(localSummarize(settings({ localLlmUrl: 'https://api.openai.com' }), 'x', 'y', new AbortController().signal,
    { request: async (url) => { refused.push(url); return chat('x'); } }), { message: 'local-llm' });
  await assert.rejects(localSummarize(settings({ localLlmUrl: 'http://llm.lan:11434' }), 'x', 'y', new AbortController().signal,
    { request: async (url) => { refused.push(url); return chat('x'); }, resolve: async () => [{ address: '203.0.113.4', family: 4 }] }), { message: 'local-llm' });
  assert.deepEqual(refused, [], 'no request reached a non-local destination');
  // a bad answer is an error, not a summary
  for (const answer of [async () => new Response('no', { status: 500 }), async () => chat(''), async () => chat('x'.repeat(16001)), async () => Response.json({})]) {
    await assert.rejects(localSummarize(s, 'x', 'y', new AbortController().signal, { request: answer }), { message: 'local-llm' });
  }
});

test('RP-50 with both local machines configured nothing goes outside, and no recording identifiers are in the text', async () => {
  const s = settings({ localAsrUrl: 'http://127.0.0.1:9000', localLlmUrl: 'http://127.0.0.1:11434', localLlmModel: 'qwen2.5:7b' });
  const calls = [];
  const out = await processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, s, extract, async (url, options) => {
    calls.push(url);
    if (url.startsWith('http://127.0.0.1:9000')) return Response.json({ text: 'bài học hôm nay nói về phân số' });
    assert.equal(url, 'http://127.0.0.1:11434/v1/chat/completions');
    const body = options.body;
    assert.ok(!/phong-bi-mat|id-khong-gui|drive-khong-gui/.test(body), 'no room, recording or drive identifiers reach the model');
    assert.equal(options.headers.authorization, undefined);
    assert.match(JSON.parse(body).messages[1].content, /phân số/);
    return chat('Tổng kết bài học');
  });
  assert.equal(out, 'Tổng kết bài học');
  assert.deepEqual(calls, ['http://127.0.0.1:9000/v1/audio/transcriptions', 'http://127.0.0.1:11434/v1/chat/completions']);
  assert.ok(!calls.some((u) => u.includes('openai')), 'nothing went to the outside service');

  // the local model fails: the run fails, and no summary request goes to OpenAI
  const bad = [];
  await assert.rejects(processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, s, extract, async (url) => {
    bad.push(url);
    if (url.startsWith('http://127.0.0.1:9000')) return Response.json({ text: 'bài học hôm nay' });
    return new Response('down', { status: 503 });
  }), { message: 'local-llm' });
  assert.deepEqual(bad, ['http://127.0.0.1:9000/v1/audio/transcriptions', 'http://127.0.0.1:11434/v1/chat/completions']);

  // a local recognizer with an OpenAI model still uses OpenAI only for the summary step
  const mixed = [];
  await processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, settings({ apiKey: 'sk-' + 'x'.repeat(30), localAsrUrl: 'http://127.0.0.1:9000' }), extract, async (url) => {
    mixed.push(url);
    if (url.startsWith('http://127.0.0.1:9000')) return Response.json({ text: 'bài học' });
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Tổng kết' }] }] });
  });
  assert.deepEqual(mixed, ['http://127.0.0.1:9000/v1/audio/transcriptions', 'https://api.openai.com/v1/responses']);

  // no destination for the summary at all: disabled, before any work
  await assert.rejects(processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, settings({ localAsrUrl: 'http://127.0.0.1:9000' }), extract, async () => { throw new Error('no call'); }), { message: 'disabled' });
});
