import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ASR_LANGUAGES,
  extractWorkerEvents,
  formatTinyAsrWords,
  formatTranscriptMarkdown,
  languagePackFor,
  mergeCaptionEvent,
  sanitizeExportText,
} from '../src/tinyasr-catalog.ts';
import {
  readGatewaySettings,
  saveGatewaySettings,
  summarizeLiveRoom,
  validGatewayKey,
  validGatewayModel,
} from '../src/ai-gateway.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('tinyasr catalog resolves exact and regional language packs', () => {
  assert.ok(ASR_LANGUAGES.length >= 10);
  assert.equal(languagePackFor('vi')?.file, 'vi.tzf.gz');
  assert.equal(languagePackFor('en-US')?.file, 'en-ru-uk.tzf.gz');
  assert.equal(languagePackFor('zh-Hant')?.file, 'zh.tzf.gz');
  assert.equal(languagePackFor('xx-unknown'), undefined);
});

test('worker event extraction and markdown export sanitize untrusted text', () => {
  assert.equal(formatTinyAsrWords([{ text: 'Xin' }, { text: 'chào,' }, { text: 'bạn', join: true }]), 'Xin chào,bạn');
  const extracted = extractWorkerEvents([
    { type: 'partial', open: [{ text: 'Đang' }], tail: [{ text: 'nói...' }] },
    { type: 'commit', words: [{ text: 'Xin', start: 0.4, end: 0.7 }, { text: 'chào.', start: 0.8, end: 1.2 }] },
  ]);
  assert.equal(extracted.hasPartial, true);
  assert.equal(extracted.partialText, 'Đang nói...');
  assert.deepEqual(extracted.commits, [{ text: 'Xin chào.', startSec: 0.4, endSec: 1.2 }]);

  const state = { entries: [], partials: new Map() };
  mergeCaptionEvent(state, { type: 'partial', data: { peerId: 'p1', displayName: 'A', lang: 'vi', text: 'abc', ts: 1000 } });
  assert.equal(state.partials.size, 1);
  mergeCaptionEvent(state, { type: 'commit', data: { id: 1, peerId: 'p1', displayName: 'A', lang: 'vi', text: 'Hello <img src=x>', ts: 1000 } });
  assert.equal(state.partials.size, 0);
  assert.equal(state.entries.length, 1);
  mergeCaptionEvent(state, { type: 'history', data: [{ id: 1, peerId: 'p1', displayName: 'A', lang: 'vi', text: 'dup', ts: 1000 }, { id: 2, peerId: 'p2', displayName: 'B', lang: 'en', text: 'Second', ts: 65_000 }] });
  assert.equal(state.entries.length, 2);

  const md = formatTranscriptMarkdown(state.entries, 'Demo [room](https://evil.test)');
  assert.doesNotMatch(md, /<img|\]\(|https:\/\//);
  assert.match(md, /\*\*00:00\*\*/);
  assert.match(md, /\*\*01:04\*\*/);
  const cleaned = sanitizeExportText('ok\u202e<script>alert(1)</script>');
  assert.ok(!cleaned.includes('\u202e') && !cleaned.includes('<') && !cleaned.includes('>'));
});

test('ai-gateway validation and HTTP helpers enforce consent and response shape', async (t) => {
  assert.equal(validGatewayModel('gpt-4o-mini'), true);
  assert.equal(validGatewayModel('org/model:v1'), true);
  assert.equal(validGatewayModel('bad model'), false);
  assert.equal(validGatewayKey('gw-secret-token-123'), true);
  assert.equal(validGatewayKey('short'), false);
  assert.equal(validGatewayKey('bad space key'), false);

  const sample = {
    revision: 'rev-1',
    enabled: true,
    hasKey: true,
    configuredUrl: true,
    gatewayOrigin: 'https://gw.example.test',
    summaryModel: 'gw-mini',
    language: 'vi',
  };
  const replies = [
    Response.json(sample),
    Response.json({ ...sample, revision: 'rev-2' }),
    Response.json({ text: '## Summary', kind: 'meeting', language: 'vi', linesUsed: 2, createdAt: 1700000000000 }),
  ];
  const mockFetch = t.mock.method(globalThis, 'fetch', async () => replies.shift());

  assert.deepEqual(await readGatewaySettings(), sample);
  assert.equal((await saveGatewaySettings(sample, 'new-secret-key-99', false)).revision, 'rev-2');
  await assert.rejects(saveGatewaySettings({ ...sample, hasKey: false }, '', false));
  await assert.rejects(summarizeLiveRoom('room-1', { kind: 'meeting', language: 'vi', consent: false }));
  const res = await summarizeLiveRoom('room-1', { kind: 'meeting', language: 'vi', consent: true });
  assert.equal(res.text, '## Summary');
  assert.equal(mockFetch.mock.callCount(), 3);
  assert.equal(mockFetch.mock.calls[2].arguments[0], '/api/rooms/room-1/summary');
});

test('admin.html, index.html, and i18n.ts include bilingual TinyASR and gateway UI without breaking legacy IDs', () => {
  const adminHtml = read('admin.html');
  for (const id of ['gw-settings', 'gw-enabled', 'gw-key', 'gw-remove', 'gw-model', 'gw-language']) {
    assert.ok(adminHtml.includes(`id="${id}"`), id);
  }
  const indexHtml = read('index.html');
  for (const id of ['toggle-captions', 'caption-overlay', 'transcript-panel', 'asr-toggle', 'asr-lang', 'live-notes-dialog', 'live-notes-consent']) {
    assert.ok(indexHtml.includes(`id="${id}"`), id);
  }
  assert.ok(!indexHtml.includes('id="summary-consent"'), 'must keep legacy summary-consent out of index.html');

  const [en, vi] = read('src/i18n.ts').split('  vi: {');
  for (const key of [
    'gw.title', 'gw.settings', 'gw.enable', 'gw.key', 'gw.model', 'gw.save', 'gw.disabled', 'gw.empty',
    'asr.title', 'captions.asrToggle', 'captions.asrHint', 'captions.summarize',
    'liveSummary.title', 'liveSummary.agree', 'liveSummary.generate',
  ]) {
    assert.ok(en.includes(`'${key}':`), `missing EN key ${key}`);
    assert.ok(vi.includes(`'${key}':`), `missing VI key ${key}`);
  }
});
