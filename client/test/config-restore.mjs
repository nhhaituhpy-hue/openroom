import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeValue, readPreview } from '../src/config-restore-model.ts';

const preview = {
  ok: true, exportedAt: '2026-01-05T10:00:00.000Z',
  changes: [{ key: 'admin.allowedDomains', before: ['old.test'], after: ['new.test'], note: 'Domains.' }],
  unchanged: ['templates'], skipped: [{ key: 'ai', reason: 'manual' }, { key: 'storage.policy', reason: 'drive-required' }],
};

test('RP-55 the restore view shows a preview, refuses a bad package and keeps before/after readable', () => {
  const view = readPreview(preview);
  assert.equal(view.ok, true);
  assert.equal(view.changes[0].key, 'admin.allowedDomains');
  assert.equal(view.skipped.length, 2);
  assert.deepEqual(readPreview({ ok: false, error: 'invalid' }), { ok: false, error: 'invalid' });
  assert.deepEqual(readPreview({ ok: false, error: 'unsupported' }), { ok: false, error: 'unsupported' });
  assert.equal(readPreview({ ok: true, changes: [{ key: 1 }] }).ok, false);
  assert.equal(readPreview(null).ok, false);
  assert.equal(describeValue(['a', 'b']), '["a","b"]');
  assert.equal(describeValue(null), 'null');
  assert.ok(describeValue('x'.repeat(300)).length <= 140);

  const view_ = readFileSync(new URL('../src/config-restore.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['config-restore-file', 'config-restore-preview', 'config-restore-apply', 'config-restore-undo', 'config-restore-changes', 'config-restore-skipped']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(view_.includes("JSON.stringify({ package: pkg, apply: true })"), 'the apply request says apply: true');
  assert.ok(view_.includes("'/api/admin/config-restore/undo'"));
  assert.ok(view_.includes("t('restore.changesFound'") && view_.includes("'restore.skipManual'"));
  assert.ok(html.includes('data-i18n="restore.undoNote"'));
});
