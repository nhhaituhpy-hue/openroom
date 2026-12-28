import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-asr-settings-'));
process.env.DATA_DIR = dir;
const { store } = await import('../dist/store.js');
const { aiSettings, readAI, saveAI } = await import('../dist/aiSettings.js');
store.commitAdmin({ ...store.data.admin, configured: true, email: 'owner@example.test', allowedDomains: ['example.test'] });

test('RP-49 the local recognizer address is stored only when it is local, and needs no key', () => {
  const base = { enabled: false, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 60, language: 'vi', revision: aiSettings().revision };
  // a public or credential-bearing address is refused at save time
  for (const localAsrUrl of ['https://api.openai.com', 'http://user:pass@127.0.0.1:9000', 'ftp://127.0.0.1', 'http://127.0.0.1:9000/?x=1', 'http://asr.example.com']) {
    assert.throws(() => saveAI({ ...base, localAsrUrl }), { message: 'invalid' }, localAsrUrl);
  }
  assert.equal(aiSettings().localAsrUrl, undefined);
  // a local address is accepted, and a local-only deployment can be enabled without an OpenAI key
  const saved = saveAI({ ...base, enabled: true, localAsrUrl: 'http://127.0.0.1:9000' });
  assert.equal(saved.enabled, true);
  assert.equal(saved.hasKey, false);
  assert.equal(saved.localAsrUrl, 'http://127.0.0.1:9000');
  assert.equal(readAI().apiKey, undefined);
  // enabling without a key and without a local recognizer is still refused
  assert.throws(() => saveAI({ ...base, revision: saved.revision, enabled: true }), { message: 'invalid' });
  // the address can be cleared again; then a key is required to stay enabled
  const cleared = saveAI({ ...base, revision: saved.revision, enabled: false, localAsrUrl: '' });
  assert.equal(cleared.localAsrUrl, undefined);
  assert.throws(() => saveAI({ ...base, revision: cleared.revision, enabled: true }), { message: 'invalid' });
  fs.rmSync(dir, { recursive: true, force: true });
});
