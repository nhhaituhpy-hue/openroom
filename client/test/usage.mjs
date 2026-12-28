import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatBytes, policyRequest, readPolicy, readReport } from '../src/usage-model.ts';

const report = {
  range: 'month', from: '2026-01-01', to: '2026-01-07', departmentId: null, enabled: true,
  coverage: { requestedDays: 7, daysWithData: 2, samples: 2, firstDay: '2026-01-05', lastDay: '2026-01-06' },
  totals: { joins: 4, sentBytes: 3_750_000, receivedBytes: 500_000, rttSamples: 2, avgRttMs: 30 },
  rows: [{ day: '2026-01-05', joins: 3, sentBytes: 1_750_000, receivedBytes: 500_000, rttSamples: 2, avgRttMs: 30 }],
  departments: [{ id: 'd1', name: 'Tổ Toán' }],
  notes: { joinsAreNotUniquePeople: true, units: { bytes: 'bytes', rtt: 'ms', day: 'UTC' } },
};

test('RP-53 the usage view keeps units, coverage and the joins-are-not-people note, and refuses broken data', () => {
  const parsed = readReport(report);
  assert.ok(parsed);
  assert.equal(parsed.totals.joins, 4);
  assert.equal(parsed.coverage.requestedDays, 7);
  assert.equal(parsed.notes.joinsAreNotUniquePeople, true);
  assert.equal(formatBytes(3_750_000), '3.6 MB');
  // no number is invented: a missing average stays null, a broken report is refused
  assert.equal(readReport({ ...report, rows: [{ day: '2026-01-05', joins: 1, sentBytes: 2, receivedBytes: 0, rttSamples: 0, avgRttMs: null }] }).rows[0].avgRttMs, null);
  assert.equal(readReport({ ...report, totals: { ...report.totals, joins: 'x' } }), null);
  assert.equal(readReport({ ...report, rows: [{ day: 'x', joins: -1, sentBytes: 0, receivedBytes: 0, rttSamples: 0 }] }), null);
  assert.equal(readReport({ ...report, range: 'week' }), null);
  assert.equal(readReport(null), null);

  assert.equal(readPolicy({ enabled: false, retentionDays: 30, revision: 'r' }).enabled, false);
  assert.equal(readPolicy({ enabled: true, retentionDays: 0, revision: 'r' }), null);
  assert.equal(readPolicy({ enabled: true, retentionDays: 30, revision: '' }), null);
  assert.deepEqual(policyRequest({ enabled: false, retentionDays: 30, revision: 'r' }, true, 14), { enabled: true, retentionDays: 14, revision: 'r' });
  assert.equal(policyRequest({ enabled: false, retentionDays: 30, revision: 'r' }, true, 400), null);

  const view = readFileSync(new URL('../src/usage.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="usage-policy-form"') && html.includes('id="usage-rows"') && html.includes('id="usage-coverage"'));
  assert.ok(view.includes("t('usage.totals'") && view.includes("t('usage.coverage'"));
  assert.ok(html.includes('data-i18n="usage.note"'), 'the joins-are-not-people note is in the page');
});
