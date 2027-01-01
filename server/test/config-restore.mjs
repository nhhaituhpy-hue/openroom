import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-restore-'));
process.env.DATA_DIR = dir;
const { store } = await import('../dist/store.js');
const { exportConfigBackup } = await import('../dist/configBackup.js');
const { applyRestore, previewRestore, undoAvailable, undoRestore } = await import('../dist/configRestore.js');
const { readPolicy, savePolicy } = await import('../dist/usageStats.js');

store.commitAdmin({ ...store.data.admin, configured: true, email: 'owner@example.test', allowedDomains: ['old.test'], setupAt: 1700000000000, fromEmail: 'no-reply@old.test' });
store.data.retentionDays = 30;
store.data.storage = { policy: { mode: 'server', days: 7 }, revision: 'r0' };
store.data.templates = { keep: { id: 'keep', name: 'Old', createdAt: 1 } };
store.data.directory = { revision: 1, managed: true, departments: [{ id: randomUUID(), name: 'Tổ Văn', disabled: false }], accounts: [], audit: [] };

test('RP-55 a preview lists the changes, an invalid package changes nothing, apply writes and undo puts it back', () => {
  // a package from another installation: new domains, longer retention, stats on, a new department, other templates
  const dept = randomUUID();
  const pkg = {
    format: 'openroom-config', version: 1, exportedAt: '2026-01-05T10:00:00.000Z',
    included: {
      'admin.allowedDomains': ['new.test', 'second.test'],
      'admin.retentionDays': 90,
      'stats.policy': { enabled: true, retentionDays: 14 },
      'storage.policy': { mode: 'server', days: 15 },
      'directory.departments': [{ id: dept, name: 'Tổ Toán', disabled: false }],
      'templates': { t1: { id: 't1', name: 'Mới', createdAt: 2 } },
      'ai': { enabled: true, summaryModel: 'gpt-5.4-mini' },
      'mail': { provider: 'smtp', from: 'x@new.test', host: 'smtp.new.test', port: 587 },
    },
    manifest: { included: [], excluded: [] },
  };
  assert.equal(undoAvailable().available, false);

  // invalid packages: nothing changes
  const before = JSON.stringify(exportConfigBackup().included);
  for (const bad of [null, {}, { ...pkg, format: 'x' }, { ...pkg, version: 2 }, { ...pkg, included: { ...pkg.included, 'admin.allowedDomains': ['not a domain'] } },
    { ...pkg, included: { ...pkg.included, 'admin.retentionDays': -1 } }, { ...pkg, included: { ...pkg.included, 'stats.policy': { enabled: 'yes', retentionDays: 3 } } },
    { ...pkg, included: { ...pkg.included, 'directory.departments': [{ id: 'not-a-uuid', name: 'X', disabled: false }] } },
    { ...pkg, included: { ...pkg.included, 'storage.policy': { mode: 'server', days: 4 } } },
    { ...pkg, included: { ...pkg.included, 'templates': [] } }]) {
    const preview = previewRestore(bad);
    assert.equal(preview.ok, false, `preview rejects ${JSON.stringify(bad)?.slice(0, 60)}`);
    const result = applyRestore(bad);
    assert.equal(result.ok, false);
  }
  assert.equal(JSON.stringify(exportConfigBackup().included), before, 'rejected packages left the configuration untouched');
  assert.equal(undoAvailable().available, false);

  // unknown top-level section is unsupported, not applied
  const unknown = previewRestore({ ...pkg, included: { ...pkg.included, futureSection: { a: 1 } } });
  assert.deepEqual(unknown, { ok: false, error: 'unsupported' });

  // preview: every change named, credential sections skipped, nothing written
  const preview = previewRestore(pkg);
  assert.equal(preview.ok, true);
  const keys = preview.changes.map((c) => c.key).sort();
  assert.deepEqual(keys, ['admin.allowedDomains', 'admin.retentionDays', 'directory.departments', 'stats.policy', 'storage.policy', 'templates']);
  assert.deepEqual(preview.changes.find((c) => c.key === 'admin.allowedDomains').after, ['new.test', 'second.test']);
  assert.equal(preview.changes.find((c) => c.key === 'directory.departments').after[0].name, 'Tổ Toán');
  assert.deepEqual(preview.skipped.map((s) => s.key).sort(), ['ai', 'mail'], 'sections holding credentials are skipped for manual setup');
  assert.equal(JSON.stringify(exportConfigBackup().included), before, 'a preview writes nothing');

  // apply
  const result = applyRestore(pkg);
  assert.equal(result.ok, true);
  assert.equal(result.applied, true);
  assert.equal(result.rollback, true);
  assert.deepEqual(store.data.admin.allowedDomains, ['new.test', 'second.test']);
  assert.equal(store.data.retentionDays, 90);
  assert.deepEqual(readPolicy(), { enabled: true, retentionDays: 14, revision: readPolicy().revision });
  assert.deepEqual(store.data.storage.policy, { mode: 'server', days: 15 });
  assert.deepEqual(store.data.directory.departments.map((d) => d.name).sort(), ['Tổ Toán', 'Tổ Văn'], 'existing department kept, new one added');
  assert.deepEqual(Object.keys(store.data.templates), ['t1']);
  assert.equal(undoAvailable().available, true);

  // the same package again: nothing to change
  const again = applyRestore(pkg);
  assert.equal(again.ok, true);
  assert.equal(again.applied, false);
  assert.deepEqual(again.changes, []);

  // undo puts the configuration back
  const undo = undoRestore();
  assert.equal(undo.ok, true);
  assert.deepEqual(store.data.admin.allowedDomains, ['old.test']);
  assert.equal(store.data.retentionDays, 30);
  assert.deepEqual(readPolicy().enabled, false);
  assert.deepEqual(store.data.storage.policy, { mode: 'server', days: 7 });
  assert.deepEqual(Object.keys(store.data.templates), ['keep']);
  assert.deepEqual(store.data.directory.departments.map((d) => d.name).sort(), ['Tổ Toán', 'Tổ Văn'], 'a department added by a restore is kept');
  assert.equal(undoAvailable().available, false, 'the rollback snapshot is used once');
  assert.equal(undoRestore().ok, false);
  assert.equal(undoRestore().error, 'none');

  // zero days (keep forever) is a valid setting: restore it, then put it back
  const zero = applyRestore({ ...pkg, included: { 'admin.retentionDays': 0 } });
  assert.equal(zero.ok, true);
  assert.equal(store.data.retentionDays, 0);
  assert.equal(undoRestore().ok, true);
  assert.equal(store.data.retentionDays, 30, 'undo returned to the value in force before that restore');
  assert.equal(undoAvailable().available, false);

  // a storage policy that needs Drive is skipped, not applied
  const drive = previewRestore({ ...pkg, included: { 'storage.policy': { mode: 'drive', days: 30 } } });
  assert.equal(drive.ok, true);
  assert.deepEqual(drive.skipped, [{ key: 'storage.policy', reason: 'drive-required' }]);
  assert.equal(drive.changes.length, 0);

  // a department whose name already exists is not added twice
  const clash = previewRestore({ ...pkg, included: { 'directory.departments': [{ id: randomUUID(), name: 'Tổ Văn', disabled: false }] } });
  assert.equal(clash.changes.length, 0);
  assert.equal(clash.skipped[0].reason, 'name-exists');

  // routes: admin only
  const http = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  for (const route of ["if (path === '/api/admin/config-restore') {", "if (path === '/api/admin/config-restore/undo' && method === 'POST') {"]) {
    const at = http.indexOf(route);
    assert.ok(at > 0);
    assert.ok(http.slice(at, at + 400).includes("if (s?.role !== 'admin') return sendJson(res, 401"), `${route} admin-only`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
