import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatBytes, readStorageReport, storageSummary } from '../src/storage-report-model.ts';

test('RP-51 the admin storage view warns on low space and says so when it cannot measure', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * 1024 ** 3), '5.0 GB');
  const critical = readStorageReport({ ok: true, totalBytes: 4_000_000_000, freeBytes: 40_000_000, usedBytes: 3_960_000_000,
    freePercent: 1, recordingsBytes: 3_500_000_000, recordingsFiles: 42, level: 'critical' });
  assert.equal(critical.ok, true);
  assert.equal(storageSummary(critical).level, 'critical');
  assert.equal(storageSummary(critical).params.files, '42');
  const low = readStorageReport({ ok: true, totalBytes: 100, freeBytes: 8, usedBytes: 92, freePercent: 8, recordingsBytes: 50, recordingsFiles: 1, level: 'low' });
  assert.equal(storageSummary(low).level, 'low');
  const ok = readStorageReport({ ok: true, totalBytes: 100, freeBytes: 80, usedBytes: 20, freePercent: 80, recordingsBytes: 10, recordingsFiles: 1, level: 'ok' });
  assert.equal(storageSummary(ok).level, 'ok');
  // anything unexpected is unmeasured, never treated as safe
  for (const bad of [null, {}, { ok: false, reason: 'unmeasured' }, { ok: true, totalBytes: 0, freeBytes: 0, level: 'ok' },
    { ok: true, totalBytes: 10, freeBytes: 20, level: 'ok' }, { ok: true, totalBytes: 10, freeBytes: 5, level: 'great' },
    { ok: true, totalBytes: 'x', freeBytes: 5, level: 'ok' }]) {
    assert.equal(storageSummary(readStorageReport(bad)).level, 'unmeasured');
  }
  // the view only reads: no delete or remove call anywhere in it
  const view = readFileSync(new URL('../src/storage-report.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(!/DELETE|\.remove\(|deleteRecording|fetch\([^)]*method:\s*'DELETE'/.test(view));
  assert.ok(html.includes('id="disk-space"') && html.includes('id="disk-space-warning"') && html.includes('id="disk-space-refresh"'));
  assert.ok(view.includes("t(level === 'unmeasured' ? 'disk.unmeasured' : `disk.${level}`)"));
});
