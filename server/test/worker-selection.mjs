import assert from 'node:assert/strict';
import test from 'node:test';

process.env.MEDIA_WORKERS = '2';
process.env.WORKER_SCHEDULER = 'least-load';
process.env.RTC_MIN_PORT = '54100';
process.env.RTC_MAX_PORT = '54163';
process.env.ANNOUNCED_IP = '127.0.0.1';

const { WorkerLoadSampler, selectWorker } = await import('../dist/sfu/workerSelection.js');
const { SfuManager } = await import('../dist/sfu/SfuManager.js');
const { Peer } = await import('../dist/sfu/Peer.js');

const worker = (pid, closed = false) => ({ pid, closed, getResourceUsage: async () => ({ ru_utime: 0, ru_stime: 0 }) });

test('sampler normalizes CPU deltas, averages three intervals and expires stale samples', async () => {
  let now = 0;
  let usage = 0;
  let fail = false;
  const fake = {
    pid: 1,
    getResourceUsage: async () => {
      if (fail) throw new Error('worker unavailable');
      return { ru_utime: usage * 0.7, ru_stime: usage * 0.3 };
    },
  };
  const sampler = new WorkerLoadSampler([fake], 2000, 6000, () => now);

  await sampler.sample();
  assert.equal(sampler.cpu(fake), null, 'first sample only establishes a baseline');

  now = 2000; usage = 800;
  await sampler.sample();
  assert.ok(Math.abs(sampler.cpu(fake) - 40) < 1e-9, '700+100 ms over 2000 ms is 40% of one core');

  now = 4000; usage = 900;
  await sampler.sample();
  assert.ok(Math.abs(sampler.cpu(fake) - 22.5) < 1e-9, 'recent intervals are averaged');

  now = 6000; usage = 1100;
  await sampler.sample();
  assert.ok(Math.abs(sampler.cpu(fake) - 55 / 3) < 1e-9, 'only the last three intervals are kept');

  fail = true;
  now = 8000;
  await sampler.sample();
  assert.ok(Math.abs(sampler.cpu(fake) - 55 / 3) < 1e-9, 'a failed read keeps the last fresh sample');

  now = 12001;
  assert.equal(sampler.cpu(fake), null, 'a sample older than six seconds is unknown, not zero');

  // Overlapping calls must not double-count the same interval.
  let reads = 0;
  const slow = {
    pid: 2,
    getResourceUsage: async () => {
      reads++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { ru_utime: 0, ru_stime: 0 };
    },
  };
  const s2 = new WorkerLoadSampler([slow], 2000, 6000, () => now);
  await Promise.all([s2.sample(), s2.sample(), s2.sample()]);
  assert.equal(reads, 1, 'a sampler does not start overlapping reads');
});

test('least-load respects the CPU band, workload tie-breaker and round-robin fallback', () => {
  const a = worker(1);
  const b = worker(2);
  const loads = (x, y) => new Map([[a, x], [b, y]]);
  const cpus = (x, y) => new Map([[a, x], [b, y]]);

  assert.deepEqual(
    selectWorker({ workers: [a, b], scheduler: 'round-robin', nextIndex: 0, loads: loads(100, 0), cpus: cpus(99, 0) }),
    { worker: a, nextIndex: 1 },
    'round-robin ignores load and CPU',
  );
  assert.equal(
    selectWorker({ workers: [a, b], scheduler: 'least-load', nextIndex: 0, loads: loads(10, 50), cpus: cpus(15, 10) }).worker,
    a,
    'a worker within five CPU points is still eligible and wins on lower load',
  );
  assert.equal(
    selectWorker({ workers: [a, b], scheduler: 'least-load', nextIndex: 0, loads: loads(10, 50), cpus: cpus(15.1, 10) }).worker,
    b,
    'CPU outside the five-point band is excluded even with more work',
  );
  assert.equal(
    selectWorker({ workers: [a, b], scheduler: 'least-load', nextIndex: 0, loads: loads(1, 50), cpus: cpus(null, 10) }).worker,
    a,
    'if any CPU sample is missing, compare internal load across all live workers',
  );
  const first = selectWorker({ workers: [a, b], scheduler: 'least-load', nextIndex: 0, loads: loads(1, 1), cpus: cpus(null, null) });
  const second = selectWorker({ workers: [a, b], scheduler: 'least-load', nextIndex: first.nextIndex, loads: loads(1, 1), cpus: cpus(null, null) });
  assert.deepEqual([first.worker.pid, second.worker.pid], [1, 2], 'equal workers rotate instead of pinning one');
  assert.throws(
    () => selectWorker({ workers: [worker(1, true)], scheduler: 'least-load', nextIndex: 0, loads: new Map(), cpus: new Map() }),
    /no mediasoup worker available/,
  );
});

test('SfuManager assigns new rooms to the lighter worker and reserves concurrent creation', async () => {
  const manager = new SfuManager();
  await manager.init();
  try {
    const [a, b, c] = await Promise.all([
      manager.getOrCreateRoom('room-a'),
      manager.getOrCreateRoom('room-b'),
      manager.getOrCreateRoom('room-c'),
    ]);
    assert.equal(manager.workers.length, 2);
    const assignments = [a, b, c].map((room) => manager.getWorkerForRoom(room.id)?.pid);
    assert.equal(new Set(assignments).size, 2, 'three simultaneous rooms use both workers');
    assert.deepEqual([...assignments].sort(), [assignments[0], assignments[0], assignments[1]].sort(), 'distribution is 2-1');

    // Add real peers and producers to room a so its workload score is much higher.
    const heavy = manager.getWorkerForRoom('room-a');
    for (let i = 0; i < 5; i++) {
      const peer = new Peer(`load-${i}`, `Load ${i}`);
      peer.producers.set(`p-${i}-a`, { id: `p-${i}-a`, kind: 'audio' });
      peer.producers.set(`p-${i}-v`, { id: `p-${i}-v`, kind: 'video' });
      a.addPeer(peer);
    }
    const d = await manager.getOrCreateRoom('room-d');
    assert.notEqual(manager.getWorkerForRoom('room-d'), heavy, 'new room avoids the loaded worker');
    assert.equal(d.id, 'room-d');

    // Same room id reuses one router; failed creation must not leave a reservation.
    const before = manager.roomCount;
    await manager.getOrCreateRoom('room-d');
    assert.equal(manager.roomCount, before, 'same room id does not create a second router');

    for (const room of manager.listRooms()) room.close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(manager.roomCount, 0, 'closed rooms leave the registry');
  } finally {
    for (const w of manager.workers) w.close();
  }
});

test('invalid WORKER_SCHEDULER is rejected at startup', async () => {
  const { execFileSync } = await import('node:child_process');
  assert.throws(() => execFileSync(process.execPath, [
    '--input-type=module',
    '-e',
    "process.env.WORKER_SCHEDULER='bogus'; await import('./dist/config.js')",
  ], { cwd: new URL('..', import.meta.url).pathname, stdio: 'pipe' }), /Invalid WORKER_SCHEDULER/);
});

test('UDP and TCP candidates use the announced address and configured RTC range', async () => {
  const manager = new SfuManager();
  await manager.init();
  try {
    const room = await manager.getOrCreateRoom('ice');
    const peer = new Peer('publisher', 'Publisher');
    room.addPeer(peer);
    const transport = await room.createTransport(peer, 'send');
    const candidates = transport.iceCandidates;
    assert.deepEqual(candidates.map(c => c.protocol).sort(), ['tcp', 'udp']);
    for (const candidate of candidates) {
      assert.equal(candidate.address, '127.0.0.1');
      assert.ok(candidate.port >= 54100 && candidate.port <= 54163);
    }
  } finally {
    for (const room of manager.listRooms()) room.close();
    for (const worker of manager.workers) worker.close();
  }
});

test('room traffic takes only transport counters and converts RTCP seconds to milliseconds', async () => {
  const manager = new SfuManager();
  const transport = rows => ({ getStats: async () => rows });
  const peer = {
    sendTransport: transport([
      { type: 'sctp-transport', bytesSent: 91, bytesReceived: 81 },
      { type: 'transport', bytesSent: 10, bytesReceived: 20, roundTripTime: 0.025 },
    ]),
    recvTransport: transport([
      { type: 'transport', bytesSent: 3, bytesReceived: 6, roundTripTime: 0.036 },
    ]),
  };
  manager.rooms.set('traffic', { listPeers: () => [peer] });
  assert.deepEqual(await manager.roomTraffic('traffic'), { sentBytes: 13, receivedBytes: 26, rttMs: 30.5 });
  peer.sendTransport = transport([{ type: 'transport', bytesSent: 4, bytesReceived: 5 }]);
  peer.recvTransport = null;
  assert.deepEqual(await manager.roomTraffic('traffic'), { sentBytes: 4, receivedBytes: 5, rttMs: null });
});
