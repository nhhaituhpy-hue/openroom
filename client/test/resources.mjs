import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readResources } from '../src/resources-model.ts';

test('RP-52 the admin load view shows unknowns plainly and never invents a number', () => {
  const measured = readResources({ at: 5, scope: 'host', cpu: { percent: 37.5, unknown: false },
    memory: { totalBytes: 16_000_000_000, usedBytes: 6_000_000_000, unknown: false },
    workers: [{ index: 0, rooms: 1, peers: 2, load: 6, cpuPercent: 12.5 }, { index: 1, rooms: 0, peers: 0, load: 0, cpuPercent: null }],
    sampling: { workerIntervalMs: 2000, workerStaleMs: 6000, hostStaleMs: 15000 } });
  assert.equal(measured.state, 'measured');
  assert.equal(measured.cpu.percent, 37.5);
  assert.equal(measured.workers.length, 2);
  assert.equal(measured.workers[1].cpuPercent, null, 'a stale worker sample stays unknown');
  // missing numbers are unknown, not zero
  const partial = readResources({ at: 5, scope: 'host', cpu: { percent: null, unknown: true, reason: 'first-sample' },
    memory: { totalBytes: null, usedBytes: null, unknown: true, reason: 'unreadable' }, workers: [] });
  assert.equal(partial.state, 'measured');
  assert.equal(partial.cpu.unknown, true);
  assert.equal(partial.memory.unknown, true);
  // anything unexpected is unmeasured
  for (const bad of [null, {}, { at: 5, scope: 'worker' }, { at: 'x', scope: 'host' }, { scope: 'host' }]) {
    assert.equal(readResources(bad).state, 'unmeasured');
  }
  const view = readFileSync(new URL('../src/resources.ts', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="resources"') && html.includes('id="resources-workers"') && html.includes('id="resources-scope"'));
  assert.ok(view.includes("t('res.workerUnknown')") && view.includes("t('res.cpuUnknown')") && view.includes("t('res.memUnknown')"));
  assert.ok(view.includes('15_000'), 'the view polls, so the second reading gives a CPU number');
});
