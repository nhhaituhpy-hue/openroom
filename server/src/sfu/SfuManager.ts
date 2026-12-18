import * as mediasoup from 'mediasoup';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { Room } from './Room.js';

/**
 * Owns the pool of mediasoup workers (one per CPU core by default) and
 * distributes rooms across them round-robin. Each room lives on a single
 * worker; 500 participants in one room therefore need a single worker that
 * is sized to handle that many transports/producers — see docs/scaling-500.md.
 */
export class SfuManager {
  public readonly workers: mediasoup.types.Worker[] = [];
  private readonly rooms = new Map<string, Room>();
  private nextWorkerIndex = 0;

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

  private async initRoom(roomId: string): Promise<Room> {
    let room = this.rooms.get(roomId);
    if (!room) {
      const worker = this.workers[this.nextWorkerIndex % this.workers.length];
      this.nextWorkerIndex = (this.nextWorkerIndex + 1) % this.workers.length;
      room = new Room(roomId);
      await room.init(worker);
      room.on('closed', () => this.rooms.delete(roomId));
      this.rooms.set(roomId, room);
      logger.info(`[room:${roomId}] created on worker pid ${worker.pid}`);
    }
    return room;
  }

  getRoom(roomId: string): Room | undefined {
    return this.rooms.get(roomId);
  }

  listRooms(): Room[] {
    return [...this.rooms.values()];
  }

  get roomCount(): number {
    return this.rooms.size;
  }
}