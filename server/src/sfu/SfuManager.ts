import * as mediasoup from 'mediasoup';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { Room } from './Room.js';
import { WorkerLoadSampler, selectWorker } from './workerSelection.js';

/**
 * Owns the pool of mediasoup workers (one per CPU core by default) and
 * distributes rooms across them. Each room lives on a single worker; 500
 * participants in one room therefore need a single worker that is sized to
 * handle that many transports/producers — see docs/scaling-500.md.
 *
 * WORKER_SCHEDULER=round-robin keeps the historical assignment. least-load
 * picks the worker with the lowest fresh CPU (within a 5-point band) and then
 * the smallest current workload score. Rooms are never moved while active.
 */
export class SfuManager {
  public readonly workers: mediasoup.types.Worker[] = [];
  private readonly rooms = new Map<string, Room>();
  private readonly roomWorkers = new Map<string, mediasoup.types.Worker>();
  private readonly pendingByWorker = new Map<mediasoup.types.Worker, number>();
  private nextWorkerIndex = 0;
  private sampler?: WorkerLoadSampler;

  async init(): Promise<void> {
    for (let i = 0; i < config.numWorkers; i++) {
      const worker = await mediasoup.createWorker({
        logLevel: config.mediaLogLevel as mediasoup.types.WorkerLogLevel,
        logTags: [
          'info',
          'ice',
          'dtls',
          'rtp',
          'srtp',
          'rtcp',
          'rtx',
          'bwe',
          'score',
          'simulcast',
          'svc',
          'sctp',
        ],
        rtcMinPort: config.rtcMinPort,
        rtcMaxPort: config.rtcMaxPort,
      });
      worker.on('died', (err) => {
        logger.error(`mediasoup worker ${worker.pid} died unexpectedly:`, err);
        process.exit(1);
      });
      this.workers.push(worker);
    }
    // RP-52: the load sampler always runs so the administrator can see each
    // worker's CPU; selection still only uses it for the least-load scheduler.
    this.sampler = new WorkerLoadSampler(this.workers);
    this.sampler.start();
    logger.info(`created ${this.workers.length} mediasoup worker(s)`);
  }

  private readonly creating = new Map<string, Promise<Room>>();
  async getOrCreateRoom(roomId: string): Promise<Room> {
    const existing = this.rooms.get(roomId) ?? this.creating.get(roomId);
    if (existing) return existing;
    const pending = this.initRoom(roomId);
    this.creating.set(roomId, pending);
    try { return await pending; } finally { this.creating.delete(roomId); }
  }

  /** RP-53: room ids currently running, for the usage sampler. */
  public roomIds(): string[] {
    return [...this.rooms.keys()];
  }

  /** RP-53: cumulative bytes and a round-trip sample for a room, read from its
   *  transports. Nothing here identifies a person. */
  public async roomTraffic(roomId: string): Promise<{ sentBytes: number; receivedBytes: number; rttMs: number | null } | null> {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    let sentBytes = 0;
    let receivedBytes = 0;
    let rttSum = 0;
    let rttCount = 0;
    for (const peer of room.listPeers()) {
      for (const transport of [peer.sendTransport, peer.recvTransport]) {
        if (!transport) continue;
        try {
          const stats = await transport.getStats();
          for (const entry of stats) {
            // Tuple, certificate and SCTP rows are not independent traffic totals.
            if (entry.type !== 'transport') continue;
            sentBytes += entry.bytesSent;
            receivedBytes += entry.bytesReceived;
            // mediasoup 3.40 reports RTCP roundTripTime in seconds.
            if (entry.roundTripTime !== undefined && entry.roundTripTime > 0) {
              rttSum += entry.roundTripTime * 1000;
              rttCount++;
            }
          }
        } catch { /* a closing transport simply has no numbers */ }
      }
    }
    return { sentBytes, receivedBytes, rttMs: rttCount ? Math.round((rttSum / rttCount) * 10) / 10 : null };
  }

  /** RP-52: per-worker position, rooms, peers, routing weight and CPU (per
   *  core, null when the sample is stale). No process ids or paths. */
  public workerReports(): Omit<import('../resourceMonitor.js').WorkerReport, 'index'>[] {
    return this.workers.map((worker) => {
      let rooms = 0;
      let peers = 0;
      for (const [roomId, assigned] of this.roomWorkers) {
        if (assigned !== worker) continue;
        const room = this.rooms.get(roomId);
        if (!room) continue;
        rooms += 1;
        peers += room.peerCount;
      }
      return { rooms, peers, load: this.workerLoad(worker), cpuPercent: this.sampler?.cpu(worker) ?? null };
    });
  }

  private workerLoad(worker: mediasoup.types.Worker): number {
    // Reserve one router plus one participant for every room being created.
    let load = 2 * (this.pendingByWorker.get(worker) ?? 0);
    for (const [roomId, assigned] of this.roomWorkers) {
      if (assigned !== worker) continue;
      const room = this.rooms.get(roomId);
      if (!room) continue;
      load += 1 + room.peerCount;
      for (const peer of room.listPeers()) {
        load += peer.producers.size + peer.consumers.size;
      }
    }
    return load;
  }

  private pickWorker(): mediasoup.types.Worker {
    const live = this.workers.filter((worker) => !worker.closed);
    if (!live.length) throw new Error('no mediasoup worker available');
    const loads = new Map(live.map((worker) => [worker, this.workerLoad(worker)]));
    const cpus = new Map(live.map((worker) => [worker, this.sampler?.cpu(worker) ?? null]));
    const result = selectWorker({
      workers: live,
      scheduler: config.workerScheduler,
      nextIndex: this.nextWorkerIndex % live.length,
      loads,
      cpus,
    });
    this.nextWorkerIndex = result.nextIndex;
    return result.worker;
  }

  private async initRoom(roomId: string): Promise<Room> {
    const existing = this.rooms.get(roomId);
    if (existing) return existing;
    const worker = this.pickWorker();
    this.pendingByWorker.set(worker, (this.pendingByWorker.get(worker) ?? 0) + 1);
    let room: Room | undefined;
    try {
      room = new Room(roomId);
      await room.init(worker);
      room.on('closed', () => {
        this.rooms.delete(roomId);
        this.roomWorkers.delete(roomId);
      });
      this.rooms.set(roomId, room);
      this.roomWorkers.set(roomId, worker);
      logger.info(`[room:${roomId}] created on worker pid ${worker.pid}`);
      return room;
    } catch (err) {
      if (room) {
        try { room.close(); } catch { /* noop */ }
      }
      throw err;
    } finally {
      const remaining = (this.pendingByWorker.get(worker) ?? 1) - 1;
      if (remaining > 0) this.pendingByWorker.set(worker, remaining);
      else this.pendingByWorker.delete(worker);
    }
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  getWorkerForRoom(roomId: string): mediasoup.types.Worker | undefined {
    return this.roomWorkers.get(roomId);
  }

  listRooms(): Room[] {
    return [...this.rooms.values()];
  }

  get roomCount(): number {
    return this.rooms.size;
  }
}
