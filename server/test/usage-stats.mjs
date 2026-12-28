import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-stats-'));
process.env.DATA_DIR = dir;
const { readPolicy, savePolicy, recordJoin, recordTraffic, pruneStats, usageReport, dayKey } = await import('../dist/usageStats.js');
const dataFile = path.join(dir, 'usage-stats.json');
const day = (y, m, d) => Date.UTC(y, m - 1, d, 12);

test('RP-53 nothing is recorded until a statistics policy is approved, and turning it off removes what was collected', () => {
  const initial = readPolicy();
  assert.equal(initial.enabled, false, 'statistics start off');
  assert.equal(initial.retentionDays, 30);
  assert.equal(recordJoin('d1', day(2026, 1, 5)), false, 'a join is not counted while off');
  assert.equal(recordTraffic('d1', { sentBytes: 1000, receivedBytes: 500, rttMs: 20 }, day(2026, 1, 5)), false);
  assert.equal(fs.existsSync(dataFile), false, 'nothing was written');

  for (const bad of [{ enabled: true, retentionDays: 0, revision: initial.revision }, { enabled: true, retentionDays: 366, revision: initial.revision },
    { enabled: 'yes', retentionDays: 30, revision: initial.revision }, { enabled: true, retentionDays: 30, revision: initial.revision, extra: 1 },
    { enabled: true, retentionDays: 30, revision: 'other' }]) {
    assert.throws(() => savePolicy(bad), { message: /invalid|stale/ });
  }
  const on = savePolicy({ enabled: true, retentionDays: 30, revision: initial.revision });
  assert.equal(on.enabled, true);
  assert.notEqual(on.revision, initial.revision);
  assert.throws(() => savePolicy({ enabled: false, retentionDays: 30, revision: initial.revision }), { message: 'stale' }, 'an old revision cannot flip the policy');
  assert.equal(recordJoin('d1', day(2026, 1, 5)), true);
  assert.equal(fs.existsSync(dataFile), true);
  const off = savePolicy({ enabled: false, retentionDays: 30, revision: on.revision });
  assert.equal(off.enabled, false);
  assert.equal(fs.existsSync(dataFile), false, 'collected aggregates are removed when the policy is withdrawn');
});

test('RP-53 joins, bytes and round-trip time are aggregated by day and department, with units and coverage', () => {
  const policy = savePolicy({ enabled: true, retentionDays: 7, revision: readPolicy().revision });
  // two days, two departments: joins are joins, bytes are bytes, rtt in ms
  recordJoin('d1', day(2026, 1, 5));
  recordJoin('d1', day(2026, 1, 5));
  recordJoin('d2', day(2026, 1, 5));
  recordTraffic('d1', { sentBytes: 1_000_000, receivedBytes: 400_000, rttMs: 20 }, day(2026, 1, 5));
  recordTraffic('d1', { sentBytes: 500_000, receivedBytes: 100_000, rttMs: 40 }, day(2026, 1, 5));
  recordTraffic('d2', { sentBytes: 250_000, receivedBytes: 0, rttMs: null }, day(2026, 1, 5));
  recordJoin('d1', day(2026, 1, 6));
  recordTraffic('d1', { sentBytes: 2_000_000, receivedBytes: 0 }, day(2026, 1, 6));

  const month = usageReport({ range: 'month', date: '2026-01' }, day(2026, 1, 7));
  assert.equal(month.rows.length, 7, 'every day of the month up to today is a row');
  const jan5 = month.rows.find((r) => r.day === '2026-01-05');
  assert.deepEqual({ joins: jan5.joins, sent: jan5.sentBytes, received: jan5.receivedBytes, samples: jan5.rttSamples, avg: jan5.avgRttMs },
    { joins: 3, sent: 1_750_000, received: 500_000, samples: 2, avg: 30 }, 'two rtt samples 20 and 40 average 30 ms');
  assert.equal(month.rows.find((r) => r.day === '2026-01-01').joins, 0);
  assert.equal(month.coverage.requestedDays, 7);
  assert.equal(month.coverage.daysWithData, 2);
  assert.equal(month.coverage.firstDay, '2026-01-05');
  assert.equal(month.coverage.lastDay, '2026-01-06');
  assert.equal(month.coverage.samples, 2);
  assert.equal(month.totals.joins, 4);
  assert.equal(month.totals.sentBytes, 3_750_000);
  assert.deepEqual(month.notes, { joinsAreNotUniquePeople: true, units: { bytes: 'bytes', rtt: 'ms', day: 'UTC' } });

  const oneDay = usageReport({ range: 'day', date: '2026-01-05', departmentId: 'd2' }, day(2026, 1, 7));
  assert.equal(oneDay.rows.length, 1);
  assert.equal(oneDay.rows[0].joins, 1);
  assert.equal(oneDay.rows[0].sentBytes, 250_000);
  assert.equal(oneDay.rows[0].avgRttMs, null, 'no sample is unknown, not 0 ms');
  assert.equal(oneDay.departmentId, 'd2');
  assert.throws(() => usageReport({ range: 'day', date: '2026-1-5' }), { message: 'invalid' });
  assert.throws(() => usageReport({ range: 'week', date: '2026-01-05' }), { message: 'invalid' });

  // the stored file holds aggregates only: no person, room, e-mail or address
  const raw = fs.readFileSync(dataFile, 'utf8');
  assert.ok(!/@|room|email|name|ip|peer/i.test(raw), 'no identifiers in the statistics file');
  assert.deepEqual(Object.keys(JSON.parse(raw).days).sort(), ['2026-01-05', '2026-01-06']);

  // retention drops days outside the approved window and keeps the rest
  assert.equal(pruneStats(day(2026, 1, 20)), 2, '7-day window removes both old days');
  assert.equal(usageReport({ range: 'month', date: '2026-01' }, day(2026, 1, 20)).coverage.daysWithData, 0);
  assert.equal(policy.retentionDays, 7);
  assert.equal(dayKey(day(2026, 1, 5)), '2026-01-05');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('RP-53 the statistics endpoints are admin-only and the sampler only records while a policy is approved', () => {
  const src = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  for (const route of ["if (path === '/api/admin/usage-policy')", "if (path === '/api/admin/usage' && method === 'GET')"]) {
    const start = src.indexOf(route);
    assert.ok(start > 0, route);
    assert.ok(src.slice(start, start + 400).includes("if (s?.role !== 'admin') return sendJson(res, 401"), `${route} is admin-only`);
  }
  const sampler = fs.readFileSync(new URL('../src/usageSampler.ts', import.meta.url), 'utf8');
  assert.ok(sampler.includes('if (!readPolicy().enabled) { previous = new Map(); return; }'), 'no policy, no sampling');
  assert.ok(sampler.includes('if (!before) continue;'), 'the first sighting is only a baseline');
  assert.ok(sampler.includes('pruneStats()'), 'retention runs from the sampler');
  const sfu = fs.readFileSync(new URL('../src/sfu/SfuManager.ts', import.meta.url), 'utf8');
  assert.ok(sfu.includes('rttSum += entry.roundTripTime;'), 'mediasoup already reports round-trip time in milliseconds');
  assert.ok(!sfu.includes('entry.roundTripTime * 1000'), 'no unit conversion is applied');
  const signaling = fs.readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  assert.ok(signaling.includes('recordJoin(departmentForRoom(targetRoomId!))'));
});
