import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-llm-settings-'));
process.env.DATA_DIR = dir;
const { store } = await import('../dist/store.js');
const { aiSettings, readAI, saveAI } = await import('../dist/aiSettings.js');
store.commitAdmin({ ...store.data.admin, configured: true, email: 'owner@example.test', allowedDomains: ['example.test'] });

test('RP-50 the local model address and name follow the same local-only rule and stay in the vault', () => {
  const base = { enabled: false, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 60, language: 'vi', revision: aiSettings().revision };
  for (const localLlmUrl of ['https://api.openai.com', 'http://u:p@127.0.0.1:11434', 'http://llm.example.com', 'ftp://127.0.0.1']) {
    assert.throws(() => saveAI({ ...base, localLlmUrl }), { message: 'invalid' }, localLlmUrl);
  }
  for (const localLlmModel of ['bad model name', 'x'.repeat(101), 'a;rm -rf', '']) {
    if (localLlmModel === '') continue; // an empty value clears the field
    assert.throws(() => saveAI({ ...base, localLlmUrl: 'http://127.0.0.1:11434', localLlmModel }), { message: 'invalid' }, localLlmModel);
  }
  // a fully local deployment: recognizer + model, no key
  const saved = saveAI({ ...base, enabled: true, localAsrUrl: 'http://127.0.0.1:9000', localLlmUrl: 'http://127.0.0.1:11434', localLlmModel: 'qwen2.5:7b' });
  assert.equal(saved.enabled, true);
  assert.equal(saved.hasKey, false);
  assert.equal(saved.localLlmUrl, 'http://127.0.0.1:11434');
  assert.equal(saved.localLlmModel, 'qwen2.5:7b');
  assert.equal(readAI().localLlmUrl, 'http://127.0.0.1:11434');
  // a model address alone cannot stand in for transcription
  assert.throws(() => saveAI({ ...base, revision: saved.revision, enabled: true, localLlmUrl: 'http://127.0.0.1:11434', localAsrUrl: '' }), { message: 'invalid' });
  // clearing the model falls back to the OpenAI summary step (needs the key)
  const cleared = saveAI({ ...base, revision: saved.revision, enabled: true, localAsrUrl: 'http://127.0.0.1:9000', localLlmUrl: '', localLlmModel: '' });
  assert.equal(cleared.localLlmUrl, undefined);
  assert.equal(cleared.localLlmModel, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});
