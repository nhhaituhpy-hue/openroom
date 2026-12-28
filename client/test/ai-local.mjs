import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('RP-49 the admin form carries the optional local recognizer address', () => {
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../src/ai-client.ts', import.meta.url), 'utf8');
  assert.ok(html.includes('id="ai-local-url"') && html.includes('id="ai-local-url-example"'), 'field and example hint');
  assert.ok(ai.includes("localUrl.value = data.localAsrUrl ?? ''"), 'existing value is shown');
  assert.ok(ai.includes('localAsrUrl') && ai.includes('saveSettings({ ...current'), 'the address is sent with the settings');
  assert.ok(api.includes('localAsrUrl?: string') && api.includes("(localAsrUrl ? { localAsrUrl } : {})"), 'it is part of the settings shape');
  assert.ok(api.includes('!body.localAsrUrl'), 'a local-only deployment may be enabled without a key');

});

test('RP-50 the admin form carries the optional local summary model, and local failures are named', () => {
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../src/ai-client.ts', import.meta.url), 'utf8');
  assert.ok(html.includes('id="ai-local-llm"') && html.includes('id="ai-local-llm-example"'));
  assert.ok(html.includes('id="ai-local-model"') && html.includes('id="ai-local-model-example"'));
  assert.ok(ai.includes("localLlm.value = data.localLlmUrl ?? ''") && ai.includes("localModel.value = data.localLlmModel ?? ''"));
  assert.ok(ai.includes('localLlmUrl: localLlmUrl || undefined, localLlmModel: localLlmModel || undefined'));
  assert.ok(api.includes('localLlmUrl?: string') && api.includes('localLlmModel?: string'));
  assert.ok(ai.includes("'local-asr','local-llm'"), 'local failures are shown by name');
});
