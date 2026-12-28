import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDestination, isLocalAddress, localUrlShape, localTranscribeJson, localCaptionProvider } from '../dist/localAsr.js';

const ok = (url, reason) => assert.equal(localUrlShape(url).ok, false, `${url} must be refused (${reason})`);

test('RP-49 only a local recognizer address is accepted, and only while it stays local', async () => {
  // loopback and private ranges are local; everything else is not
  for (const good of ['127.0.0.1', '127.8.9.10', '10.0.0.5', '172.16.0.1', '172.31.255.1', '192.168.1.9', '::1', 'fd00::1', '::ffff:10.0.0.1']) {
    assert.equal(isLocalAddress(good), true, good);
  }
  for (const bad of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '169.254.1.1', 'fe80::1', 'ff02::1', 'example.com', '1.1.1.1.1']) {
    assert.equal(isLocalAddress(bad), false, bad);
  }
  // shape: http(s), no credentials, no query, literal local host or localhost
  assert.equal(localUrlShape('http://127.0.0.1:8080').ok, true);
  assert.equal(localUrlShape('http://localhost:9000').ok, true);
  assert.equal(localUrlShape('https://192.168.1.5:8443').ok, true);
  assert.equal(localUrlShape('http://[::1]:8080').ok, true);
  ok('https://api.openai.com/v1', 'not-local');
  ok('http://user:pass@127.0.0.1:8080', 'credentials');
  ok('ftp://127.0.0.1', 'scheme');
  ok('http://127.0.0.1:8080/?token=1', 'invalid');
  ok('not a url', 'invalid');
  ok('', 'invalid');
  ok(undefined, 'invalid');
  // a name is resolved before every request; all answers must be local
  const resolve = (answers) => async () => answers;
  assert.equal((await checkDestination('http://asr.lan:9000', resolve([{ address: '10.0.0.5', family: 4 }]))).ok, true);
  assert.deepEqual(await checkDestination('http://asr.lan:9000', resolve([{ address: '8.8.8.8', family: 4 }])), { ok: false, reason: 'not-local' });
  assert.deepEqual(await checkDestination('http://asr.lan:9000', resolve([{ address: '10.0.0.5', family: 4 }, { address: '203.0.113.9', family: 4 }])), { ok: false, reason: 'not-local' }, 'one outside answer is enough to refuse');
  assert.deepEqual(await checkDestination('http://asr.lan:9000', async () => { throw new Error('nxdomain'); }), { ok: false, reason: 'unresolved' });
  assert.deepEqual(await checkDestination('http://asr.lan:9000', resolve([])), { ok: false, reason: 'unresolved' });
  let asked = 0;
  const literal = await checkDestination('http://127.0.0.1:8080'.replace('0.0.1', '0.0.1'), async () => { asked++; return [{ address: '8.8.8.8', family: 4 }]; });
  assert.equal(literal.ok, true, 'a literal loopback address needs no lookup');
  assert.equal(asked, 0);
});

test('RP-49 the local recognizer receives the audio and nothing else does, and a failure is not sent onward', async () => {
  const settings = { enabled: true, apiKey: 'sk-' + 'x'.repeat(30), transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 60, language: 'vi', revision: 'r', localAsrUrl: 'http://127.0.0.1:9000' };
  const seen = [];
  const request = async (url, options) => {
    seen.push({ url, headers: options.headers ?? {}, redirect: options.redirect });
    return Response.json({ text: 'xin chào' });
  };
  const form = new FormData();
  form.set('file', new Blob([new Uint8Array(16)], { type: 'audio/wav' }), 'audio.wav');
  const data = await localTranscribeJson(settings, form, new AbortController().signal, { request });
  assert.equal(data.text, 'xin chào');
  assert.deepEqual(seen.map((s) => s.url), ['http://127.0.0.1:9000/v1/audio/transcriptions']);
  assert.equal(seen[0].headers.authorization, undefined, 'no credential leaves for the local machine');
  assert.equal(seen[0].redirect, 'error', 'a redirect cannot bounce the audio outside');

  // a public address is refused before any request is made
  const refused = [];
  await assert.rejects(localTranscribeJson({ ...settings, localAsrUrl: 'https://api.openai.com' }, form, new AbortController().signal,
    { request: async (url) => { refused.push(url); return Response.json({ text: 'x' }); } }), { message: 'local-asr' });
  assert.deepEqual(refused, []);

  // a name that now resolves outside is refused on that very request
  await assert.rejects(localTranscribeJson({ ...settings, localAsrUrl: 'http://asr.lan:9000' }, form, new AbortController().signal,
    { request: async (url) => { refused.push(url); return Response.json({ text: 'x' }); }, resolve: async () => [{ address: '198.51.100.7', family: 4 }] }), { message: 'local-asr' });
  assert.deepEqual(refused, [], 'no request after the address turned public');

  // a local failure is an error, not a reason to try elsewhere
  const calls = [];
  const failing = async (url) => { calls.push(url); return new Response('no', { status: 500 }); };
  await assert.rejects(localTranscribeJson(settings, form, new AbortController().signal, { request: failing }), { message: 'local-asr' });
  assert.deepEqual(calls, ['http://127.0.0.1:9000/v1/audio/transcriptions']);
  assert.ok(!calls.some((u) => u.includes('openai')), 'nothing went to the outside service');

  // the caption provider built for a local setting posts to the local URL with the language
  const captionCalls = [];
  const provider = localCaptionProvider(settings, { request: async (url, options) => { captionCalls.push(url); assert.equal(options.body.get('language'), 'vi'); return Response.json({ text: 'đoạn' }); } });
  assert.equal(await provider.transcribe(new Uint8Array(8), 'audio/webm', new AbortController().signal), 'đoạn');
  assert.deepEqual(captionCalls, ['http://127.0.0.1:9000/v1/audio/transcriptions']);
});

test('RP-49 a configured local recognizer is the only destination for recordings, and its failure never falls back', async () => {
  const { processSummary } = await import('../dist/openaiSummary.js');
  const { captionProviderFor, captionsAvailable, CaptionSession } = await import('../dist/captions.js');
  const key = 'sk-' + 'x'.repeat(30);
  const settings = { enabled: true, apiKey: key, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 60, language: 'vi', revision: 'r', localAsrUrl: 'http://127.0.0.1:9000' };
  const parts = [{ part: 1, roomName: 'r', id: 'i' }];
  const extract = async () => ({ audio: new Uint8Array(32000).fill(9), durationMs: 1000 });
  const summary = (text) => Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] });

  // local success: the audio goes to the local URL, the summary still uses the language model
  const good = [];
  const out = await processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, settings, extract, async (url, options) => {
    good.push(url);
    if (url.startsWith('http://127.0.0.1:9000')) { assert.equal(options.headers?.authorization, undefined); return Response.json({ text: 'bài học hôm nay' }); }
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.match(JSON.parse(options.body).input, /bài học hôm nay/);
    return summary('Tổng kết');
  });
  assert.equal(out, 'Tổng kết');
  assert.deepEqual(good, ['http://127.0.0.1:9000/v1/audio/transcriptions', 'https://api.openai.com/v1/responses']);

  // local failure: the run fails and no transcription request ever goes to the outside
  const bad = [];
  await assert.rejects(processSummary(parts, 'lesson', 'vi', new AbortController().signal, () => {}, () => {}, settings, extract, async (url) => {
    bad.push(url);
    if (url.startsWith('http://127.0.0.1')) return new Response('down', { status: 502 });
    return summary('should not be reached');
  }), { message: 'local-asr' });
  assert.deepEqual(bad, ['http://127.0.0.1:9000/v1/audio/transcriptions'], 'no transcription went to api.openai.com');

  // without a local URL the old path is unchanged, and a local-only setting needs no key
  assert.equal(captionsAvailable({ ...settings, apiKey: undefined }), true, 'local-only captions need no key');
  assert.equal(captionsAvailable({ ...settings, apiKey: undefined, localAsrUrl: undefined }), false);
  const localCalls = [];
  const local = new CaptionSession(captionProviderFor(settings, { request: async (url) => { localCalls.push(url); return new Response('down', { status: 500 }); } }));
  local.grant('p1');
  assert.deepEqual(await local.chunk('p1', new Uint8Array(32).fill(1), 'audio/webm'), { ok: false, reason: 'failed' });
  assert.deepEqual(localCalls, ['http://127.0.0.1:9000/v1/audio/transcriptions'], 'a failing local recognizer does not try OpenAI');
});
