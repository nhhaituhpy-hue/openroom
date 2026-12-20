import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => readFileSync(new URL('../' + file,import.meta.url),'utf8');
const html=read('admin.html');
test('Drive has its own settings form outside the domains editor, with examples and no autofill for secrets',()=>{
  assert.ok(html.indexOf('id="drive-settings"')>html.indexOf('id="config-cancel"'));
  for(const id of ['drive-client-id','drive-client-secret','drive-service-account','cfg-drive-folder']) {
    assert.ok(html.includes(`for="${id}"`));
    assert.ok(html.includes(`aria-describedby="${id}-example"`));
    assert.ok(html.includes(`id="${id}-example"`));
  }
  assert.match(html,/id="drive-client-secret"[^>]*type="password"/);
  assert.match(html,/id="drive-service-account"[^>]*autocomplete="off"/);
  assert.doesNotMatch(read('src/i18n.ts'),/DRIVE_CLIENT_SECRET|DRIVE_SERVICE_ACCOUNT|DRIVE_VAULT_KEY/);
});

test('Drive warns in both languages before clearing a legacy folder and tells stale tabs to reload', () => {
  const [en, vi] = read('src/i18n.ts').split('  vi: {');
  assert.match(en, /'drive.stale': .*reload/i);
  assert.match(vi, /'drive.stale': .*tải lại/i);
  assert.match(en, /'drive.legacyConfirm': .*folder ID.*export/i);
  assert.match(vi, /'drive.legacyConfirm': .*ID thư mục.*xuất/i);
});
