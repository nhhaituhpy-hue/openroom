import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HostResources, cpuPercent, parseCpuStat, parseMemInfo, resourceReport } from '../dist/resourceMonitor.js';

const stat = (busy, idle) => `cpu  ${busy} 0 0 ${idle} 0 0 0 0 0 0\ncpu0 1 2 3\n`;
const meminfo = 'MemTotal:       16000000 kB\nMemFree:         2000000 kB\nMemAvailable:    6000000 kB\n';

test('RP-52 CPU and memory are measured over a stated period, and the first reading is unknown', () => {
  const first = parseCpuStat(stat(1000, 9000));
  assert.deepEqual(first, { total: 10000, idle: 9000 });
  assert.equal(cpuPercent(null, first), null, 'one reading is not a measurement');
  const second = parseCpuStat(stat(1800, 9200));
  // delta total 1000, delta idle 200 -> 80% busy
  assert.equal(cpuPercent(first, second), 80);
  assert.equal(cpuPercent({ total: 1000, idle: 100 }, { total: 500, idle: 50 }), null, 'counters going backwards are not a measurement');
  assert.equal(cpuPercent({ total: 1000, idle: 100 }, { total: 1000, idle: 100 }), null, 'no time passed');
  assert.equal(parseCpuStat('nonsense'), null);
  assert.equal(parseCpuStat('cpu 1 2'), null);
  assert.equal(parseCpuStat(''), null);

  assert.deepEqual(parseMemInfo(meminfo), { totalBytes: 16000000 * 1024, availableBytes: 6000000 * 1024 });
  assert.equal(parseMemInfo('MemTotal: 1000 kB'), null, 'missing MemAvailable is not a measurement');
  assert.equal(parseMemInfo('MemTotal: 1000 kB\nMemAvailable: 2000 kB'), null);
  assert.equal(parseMemInfo('MemTotal: 0 kB\nMemAvailable: 0 kB'), null);
});

test('RP-52 a missing or stale reading is reported as unknown, never as idle', () => {
  let now = 1_000_000;
  const texts = [stat(1000, 9000), stat(1500, 9100)];
  const host = new HostResources({ readStat: () => texts.shift() ?? null, readMem: () => meminfo, now: () => now, maxAgeMs: 15_000 });
  const a = host.read();
  assert.deepEqual(a.cpu, { percent: null, unknown: true, reason: 'first-sample' });
  assert.equal(a.memory.unknown, false);
  const b = host.read();
  assert.equal(b.cpu.unknown, false);
  // delta total 600, delta idle 100 -> 83.3% busy
  assert.equal(b.cpu.percent, 83.3);
  assert.equal(host.report().cpu.unknown, false);
  now += 20_000; // nothing measured since, so the last reading is stale
  const stale = host.report();
  assert.deepEqual(stale.cpu, { percent: null, unknown: true, reason: 'stale' });
  assert.deepEqual(stale.memory, { totalBytes: null, usedBytes: null, unknown: true, reason: 'stale' });

  const blind = new HostResources({ readStat: () => null, readMem: () => null });
  const missing = blind.read();
  assert.deepEqual(missing.cpu, { percent: null, unknown: true, reason: 'unreadable' });
  assert.deepEqual(missing.memory, { totalBytes: null, usedBytes: null, unknown: true, reason: 'unreadable' });
  // a worker without a fresh sample is null, not zero
  const report = resourceReport(blind, [{ rooms: 1, peers: 3, load: 9, cpuPercent: null }]);
  assert.equal(report.workers[0].cpuPercent, null);
  assert.equal(report.workers[0].index, 0);
  assert.equal(report.scope, 'host');
  assert.deepEqual(report.sampling, { workerIntervalMs: 2000, workerStaleMs: 6000, hostStaleMs: 15000 });
});

test('RP-52 the report carries no machine details and the endpoint is admin-only', () => {
  const host = new HostResources({ readStat: () => stat(1000, 9000), readMem: () => meminfo });
  const report = resourceReport(host, [{ rooms: 2, peers: 5, load: 14, cpuPercent: 12.5 }, { rooms: 0, peers: 0, load: 0, cpuPercent: null }]);
  const text = JSON.stringify(report);
  for (const leak of ['pid', 'hostname', 'hostName', '/proc', '/app', 'data', 'workerBin', 'port', 'ip']) {
    assert.ok(!new RegExp(leak, 'i').test(text), `report must not contain ${leak}`);
  }
  assert.equal(report.workers.length, 2);
  assert.equal(report.workers[1].cpuPercent, null);
  assert.equal(report.workers[0].load, 14);

  const http = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const block = http.slice(http.indexOf("if (path === '/api/admin/resources'"), http.indexOf("if (path === '/api/admin/storage'"));
  assert.ok(block.includes("if (s?.role !== 'admin') return sendJson(res, 401"), 'admin only');
  assert.ok(block.includes('resourceReport(hostResources, sfu.workerReports())'));
  const sfu = fs.readFileSync(new URL('../src/sfu/SfuManager.ts', import.meta.url), 'utf8');
  const reports = sfu.slice(sfu.indexOf('public workerReports()'), sfu.indexOf('private workerLoad('));
  assert.ok(!/\.pid\b/.test(reports), 'the worker report never exposes a process id');
  assert.ok(sfu.includes('this.sampler = new WorkerLoadSampler(this.workers);\n    this.sampler.start();'), 'the sampler runs for every scheduler');
});
