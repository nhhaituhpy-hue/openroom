import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { storageLevel, storageReport, measureRecordings, STORAGE_LOW_BYTES, STORAGE_CRITICAL_BYTES } from '../dist/storageReport.js';

const GiB = 1024 ** 3;
const disk = (totalBytes, freeBytes) => async () => ({ bsize: 4096, blocks: Math.round(totalBytes / 4096), bavail: Math.round(freeBytes / 4096) });

test('RP-51 a nearly full disk is reported and warned about; nothing is deleted', async () => {
  // a simulated disk with 3.8 GiB total and ~39 MB free
  const report = await storageReport('/does/not/matter', {
    statfs: async () => ({ bsize: 4096, blocks: 1_000_000, bavail: 10_000 }),
    measure: () => ({ bytes: 3_500_000_000, files: 42 }),
  });
  assert.equal(report.ok, true);
  assert.equal(report.level, 'critical');
  assert.equal(report.totalBytes, 4096 * 1_000_000);
  assert.equal(report.freeBytes, 4096 * 10_000);
  assert.equal(report.recordingsBytes, 3_500_000_000);
  assert.equal(report.recordingsFiles, 42);
  assert.ok(report.freePercent < 3);

  // levels: percentage or absolute headroom, whichever is worse
  assert.equal(storageLevel(80 * GiB, 100 * GiB), 'ok');
  assert.equal(storageLevel(8 * GiB, 100 * GiB), 'low', '8% free is low');
  assert.equal(storageLevel(2 * GiB, 100 * GiB), 'critical', '2% free is critical');
  assert.equal(storageLevel(4 * GiB, 6 * GiB), 'low', 'a small disk with under 5 GiB free is low even at 66%');
  assert.equal(storageLevel(500 * 1024 ** 2, 6 * GiB), 'critical', 'under 1 GiB free is critical');

  assert.equal(storageLevel(STORAGE_CRITICAL_BYTES, 100 * GiB), 'critical');
  assert.equal(storageLevel(0, 100 * GiB), 'critical', 'a full disk is never ok');

  // the store is measured from real files, read-only
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-report-'));
  fs.mkdirSync(path.join(dir, 'day-1'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.webm'), Buffer.alloc(1000));
  fs.writeFileSync(path.join(dir, 'day-1', 'b.webm'), Buffer.alloc(2500));
  const measured = await storageReport(dir, { statfs: disk(100 * GiB, 50 * GiB) });
  assert.equal(measured.ok, true);
  assert.equal(measured.level, 'ok');
  assert.equal(measured.recordingsBytes, 3500);
  assert.equal(measured.recordingsFiles, 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.webm', 'day-1'], 'nothing was deleted');
  assert.equal(fs.statSync(path.join(dir, 'a.webm')).size, 1000);
  assert.deepEqual(measureRecordings(path.join(dir, 'missing')), { bytes: 0, files: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('RP-51 when storage cannot be measured the answer is unmeasured, never safe', async () => {
  for (const statfs of [
    async () => { throw new Error('statfs failed'); },
    async () => ({ bsize: 4096, blocks: 0, bavail: 0 }),
    async () => ({ bsize: 4096, blocks: 100, bavail: 200 }),
    async () => ({ bsize: Number.NaN, blocks: 100, bavail: 10 }),
  ]) {
    assert.deepEqual(await storageReport('/x', { statfs, measure: () => ({ bytes: 0, files: 0 }) }), { ok: false, reason: 'unmeasured' });
  }
  // an unreadable recording store is also unmeasured, not empty
  assert.deepEqual(await storageReport('/x', { statfs: disk(100 * GiB, 50 * GiB), measure: () => { throw new Error('EACCES'); } }), { ok: false, reason: 'unmeasured' });

  // the endpoint is admin-only, read-only and reports the same shape
  const src = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf("if (path === '/api/admin/storage'"), src.indexOf("if (path === '/api/admin/ai')"));
  assert.ok(block.includes("if (s?.role !== 'admin') return sendJson(res, 401"), 'admin only');
  assert.ok(block.includes("await storageReport(config.recordingsDir)"));
  const module = fs.readFileSync(new URL('../src/storageReport.ts', import.meta.url), 'utf8');
  assert.ok(!/\b(rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|truncate)\b/.test(module), 'the storage report never deletes anything');
});

test('RP-51 a recordings directory that does not exist yet is measured on the filesystem it will be created on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-report-missing-'));
  const target = path.join(dir, 'recordings', 'not-created-yet');
  const asked = [];
  const report = await storageReport(target, {
    statfs: async (where) => { asked.push(where); return { bsize: 4096, blocks: Math.round(100 * GiB / 4096), bavail: Math.round(50 * GiB / 4096) }; },
  });
  assert.equal(report.ok, true);
  assert.equal(report.level, 'ok');
  assert.equal(report.recordingsBytes, 0);
  assert.equal(report.recordingsFiles, 0);
  assert.deepEqual(asked, [dir], 'the existing parent was measured');
  assert.equal(fs.existsSync(target), false, 'measuring did not create anything');
  fs.rmSync(dir, { recursive: true, force: true });
});
