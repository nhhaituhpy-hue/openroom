import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readBackup } from '../src/config-backup-model.ts';

const pkg = {
  format: 'openroom-config', version: 1, exportedAt: '2026-01-05T10:00:00.000Z',
  included: { 'admin.retentionDays': 30 },
  manifest: {
    included: [{ key: 'admin.retentionDays', note: 'Retention window.', restorable: true }],
    excluded: [{ key: 'ai.apiKey', note: 'API key — a secret.', restorable: false }],
  },
  warning: 'Items listed under excluded are not in this package and cannot be restored from it.',
};

test('RP-54 the backup view lists included and excluded items and refuses a broken package', () => {
  const view = readBackup(pkg);
  assert.equal(view.included.length, 1);
  assert.equal(view.excluded.length, 1);
  assert.equal(view.excluded[0].restorable, false);
  assert.match(view.warning, /cannot be restored/);
  for (const bad of [null, {}, { ...pkg, format: 'other' }, { ...pkg, version: 2 }, { ...pkg, manifest: { included: [{ key: 1 }], excluded: [] } },
    { ...pkg, manifest: { included: [], excluded: 'x' } }]) {
    assert.equal(readBackup(bad), null);
  }
  const view_ = readFileSync(new URL('../src/config-backup.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="config-backup-included"') && html.includes('id="config-backup-excluded"') && html.includes('id="config-backup-download"'));
  assert.ok(view_.includes("t('backup.unreadable')") && view_.includes("t('backup.notRestorable')"));
  assert.ok(html.includes('href="/api/admin/config-backup" download'));
});
