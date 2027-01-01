// RP-53: turns the transports' own byte counters into daily aggregates. Runs
// only while a statistics policy is approved; the first sighting of a room is
// a baseline, never a traffic figure.
import type { SfuManager } from './sfu/SfuManager.js';
import { store } from './store.js';
import { pruneStats, readPolicy, recordTraffic } from './usageStats.js';

export function departmentForRoom(roomId: string): string | null {
  return Object.values(store.data.rooms).find((room) => room.roomId === roomId)?.departmentId ?? null;
}

export function startUsageSampler(sfu: SfuManager, intervalMs = 30_000): NodeJS.Timeout {
  let previous = new Map<string, { sent: number; received: number }>();
  let lastPrune = 0;

  const tick = async () => {
    if (!readPolicy().enabled) { previous = new Map(); return; }
    if (Date.now() - lastPrune > 3_600_000) {
      lastPrune = Date.now();
      try { pruneStats(); } catch { /* retention runs again next hour */ }
    }
    const next = new Map<string, { sent: number; received: number }>();
    for (const roomId of sfu.roomIds()) {
      let traffic: { sentBytes: number; receivedBytes: number; rttMs: number | null } | null = null;
      try { traffic = await sfu.roomTraffic(roomId); } catch { traffic = null; }
      if (!traffic) continue;
      next.set(roomId, { sent: traffic.sentBytes, received: traffic.receivedBytes });
      const before = previous.get(roomId);
      if (!before) continue;
      try {
        recordTraffic(departmentForRoom(roomId), {
          sentBytes: Math.max(0, traffic.sentBytes - before.sent),
          receivedBytes: Math.max(0, traffic.receivedBytes - before.received),
          rttMs: traffic.rttMs,
        });
      } catch { /* a failed write must not stop the sampler */ }
    }
    previous = next;
  };

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  return timer;
}
