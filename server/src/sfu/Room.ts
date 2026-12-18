import { EventEmitter } from 'node:events';
import * as mediasoup from 'mediasoup';
import { config, mediaCodecs } from '../config.js';
import { logger } from '../logger.js';
import { Peer } from './Peer.js';
import type { ChatMessage } from '../types.js';

/**
 * A meeting room: one mediasoup Router plus the peers in it.
 *
 * The forwarding strategy is the heart of OpenRoom's 500-participant target.
 * Instead of meshing every video to every peer (O(N^2), impossible at 500),
 * the SFU selectively forwards:
 *   - audio  : the top-N loudest speakers (default 3)
 *   - video  : the top-M loudest speakers (default 6), plus any screen share
 * Every participant always sees their own local preview client-side, so the
 * speaker-forwarding model is transparent to the person who is not speaking.
 *
 * Set FORWARD_POLICY=all to disable this and forward everyone to everyone
 * (only safe for small rooms, roughly <= 12 participants).
 */
export class Room extends EventEmitter {
  public readonly id: string;
  public router!: mediasoup.types.Router;

  private activeSpeakerObserver!: mediasoup.types.ActiveSpeakerObserver;
  private audioLevelObserver!: mediasoup.types.AudioLevelObserver;

  private readonly peers = new Map<string, Peer>();
  private readonly producerPeer = new Map<string, string>(); // producerId -> peerId
  private readonly speakerHold = new Map<string, number>(); // peerId -> activeUntil(ms)
  private dominantSpeakerId: string | null = null;
  private lastSpeakerIds: string[] = [];

  private closed = false;
  private recomputeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(id: string) {
    super();
    this.id = id;
  }

  get peerCount(): number {
    return this.peers.size;
  }

  async init(worker: mediasoup.types.Worker): Promise<void> {
    this.router = await worker.createRouter({ mediaCodecs });

    this.audioLevelObserver = await this.router.createAudioLevelObserver({
      maxEntries: 20,
      threshold: config.audioLevelThreshold - 20,
      interval: 400,
    });
    this.audioLevelObserver.on('volumes', (volumes) => this.onVolumes(volumes));

    this.activeSpeakerObserver = await this.router.createActiveSpeakerObserver({ interval: 800 });
    this.activeSpeakerObserver.on('dominantspeaker', ({ producer }) =>
      this.onDominantSpeaker(producer),
    );
  }

  // --- Peer lifecycle ----------------------------------------------------

  addPeer(peer: Peer): void {
    if (this.closed) return;
    this.peers.set(peer.id, peer);
    this.emit('peer:joined', peer);
    this.emit('peers:updated');
  }

  getPeer(peerId: string): Peer | undefined {
    return this.peers.get(peerId);
  }

  listPeers(): Peer[] {
    return [...this.peers.values()];
  }

  getPeerIdForProducer(producerId: string): string | undefined {
    return this.producerPeer.get(producerId);
  }

  removePeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    this.speakerHold.delete(peerId);
    if (this.dominantSpeakerId === peerId) this.dominantSpeakerId = null;
    peer.close();
    this.emit('peer:left', peer);
    this.emit('peers:updated');
    this.scheduleRecompute();

    if (this.peers.size === 0) {
      const t = setTimeout(() => {
        if (this.peers.size === 0) this.close();
      }, 30_000);
      t.unref?.();
    }
  }

  // --- Transports --------------------------------------------------------

  async createTransport(
    peer: Peer,
    direction: 'send' | 'recv',
  ): Promise<mediasoup.types.WebRtcTransport> {
    const transport = await this.router.createWebRtcTransport({
      listenInfos: [
        { protocol: 'udp', ip: '0.0.0.0', announcedIp: config.announcedIp },
        { protocol: 'tcp', ip: '0.0.0.0', announcedIp: config.announcedIp },
      ],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
      initialAvailableOutgoingBitrate: 1_000_000,
    });

    if (direction === 'send') peer.sendTransport = transport;
    else peer.recvTransport = transport;

    transport.on('@close', () => {
      if (peer.sendTransport === transport) peer.sendTransport = null;
      if (peer.recvTransport === transport) peer.recvTransport = null;
    });

    return transport;
  }

  async connectTransport(
    peer: Peer,
    transportId: string,
    dtlsParameters: mediasoup.types.DtlsParameters,
  ): Promise<void> {
    const transport =
      peer.sendTransport?.id === transportId
        ? peer.sendTransport
        : peer.recvTransport?.id === transportId
          ? peer.recvTransport
          : null;
    if (!transport) throw new Error('transport not found');
    await transport.connect({ dtlsParameters });
    // Once the receiving side is connected we can start pushing consumers.
    if (transport === peer.recvTransport) this.scheduleRecompute();
  }

  async produce(
    peer: Peer,
    transportId: string,
    kind: 'audio' | 'video',
    rtpParameters: mediasoup.types.RtpParameters,
    appData: Record<string, unknown>,
  ): Promise<mediasoup.types.Producer> {
    const transport =
      peer.sendTransport?.id === transportId ? peer.sendTransport : null;
    if (!transport) throw new Error('send transport not found');

    const producer = await transport.produce({ kind, rtpParameters, appData });
    peer.producers.set(producer.id, producer);
    this.producerPeer.set(producer.id, peer.id);

    if (kind === 'audio') {
      this.audioLevelObserver.addProducer({ producerId: producer.id }).catch(() => {});
      this.activeSpeakerObserver.addProducer({ producerId: producer.id }).catch(() => {});
    }

    producer.on('@close', () => {
      peer.producers.delete(producer.id);
      this.producerPeer.delete(producer.id);
      if (kind === 'audio') {
        this.audioLevelObserver.removeProducer({ producerId: producer.id }).catch(() => {});
        this.activeSpeakerObserver.removeProducer({ producerId: producer.id }).catch(() => {});
      }
      this.emit('producer:closed', peer, producer.id);
      this.emit('peers:updated');
      this.scheduleRecompute();
    });

    this.emit('peers:updated');
    this.scheduleRecompute();
    return producer;
  }

  // --- Speaker tracking --------------------------------------------------

  private onVolumes(volumes: { producer: mediasoup.types.Producer; volume: number }[]): void {
    const now = Date.now();
    logger.debug(
      `[room:${this.id}] volumes:`,
      volumes.map((v) => ({ peer: this.producerPeer.get(v.producer.id), vol: v.volume })),
    );
    for (const { producer, volume } of volumes) {
      const peerId = this.producerPeer.get(producer.id);
      if (!peerId) continue;
      const peer = this.peers.get(peerId);
      if (!peer) continue;
      peer.lastAudioLevel = volume;
      peer.lastVolumeAt = now;
      if (volume >= config.audioLevelThreshold) {
        this.speakerHold.set(peerId, now + config.speakerHoldMs);
      }
    }
    this.scheduleRecompute();
  }

  private onDominantSpeaker(producer: mediasoup.types.Producer): void {
    const peerId = this.producerPeer.get(producer.id);
    if (!peerId || peerId === this.dominantSpeakerId) return;
    this.dominantSpeakerId = peerId;
    this.emit('dominant', peerId);
  }

  private getSpeakers(): Peer[] {
    const now = Date.now();
    const speaking: Peer[] = [];
    for (const peer of this.peers.values()) {
      const audio = peer.audioProducer;
      if (!audio || audio.closed || audio.paused) continue;
      const held = (this.speakerHold.get(peer.id) ?? 0) > now;
      const loud =
        peer.lastAudioLevel >= config.audioLevelThreshold && now - peer.lastVolumeAt < 2000;
      if (held || loud) speaking.push(peer);
    }
    speaking.sort((a, b) => b.lastAudioLevel - a.lastAudioLevel);
    return speaking;
  }

  // --- Forwarding --------------------------------------------------------

  private scheduleRecompute(): void {
    if (this.recomputeTimer || this.closed) return;
    this.recomputeTimer = setTimeout(() => {
      this.recomputeTimer = null;
      void this.recompute();
    }, 150);
  }

  private recompute(): void {
    if (this.closed || !this.router) return;

    const speakers = this.getSpeakers();
    logger.debug(`[room:${this.id}] speakers:`, speakers.map((p) => p.id));

    const audioList =
      config.forwardPolicy === 'all'
        ? [...this.peers.values()].filter((p) => p.audioProducer && !p.audioProducer.closed)
        : speakers.slice(0, config.activeSpeakerAudioCount);

    const videoList =
      config.forwardPolicy === 'all'
        ? [...this.peers.values()].filter((p) => p.videoProducer && !p.videoProducer.closed)
        : speakers.slice(0, config.activeSpeakerVideoCount);

    const screenList = [...this.peers.values()].filter((p) => p.screenProducer);

    const speakerIds = speakers.slice(0, config.activeSpeakerVideoCount).map((p) => p.id);
    if (speakerIds.join(',') !== this.lastSpeakerIds.join(',')) {
      this.lastSpeakerIds = speakerIds;
      this.emit('speakers', speakerIds);
    }

    for (const peer of this.peers.values()) {
      void this.applyForwardingForPeer(peer, audioList, videoList, screenList);
    }
  }

  private async applyForwardingForPeer(
    peer: Peer,
    audioList: Peer[],
    videoList: Peer[],
    screenList: Peer[],
  ): Promise<void> {
    if (!peer.recvTransport || !peer.rtpCapabilities || peer.closed) return;

    const desired = new Map<string, mediasoup.types.Producer>();

    for (const sp of audioList) {
      if (sp.id === peer.id) continue;
      const p = sp.audioProducer;
      if (p && !p.closed && !p.paused) desired.set(p.id, p);
    }
    for (const vp of videoList) {
      if (vp.id === peer.id) continue;
      const p = vp.videoProducer;
      if (p && !p.closed) desired.set(p.id, p);
    }
    for (const sp of screenList) {
      if (sp.id === peer.id) continue;
      const p = sp.screenProducer;
      if (p && !p.closed) desired.set(p.id, p);
    }

    // Close consumers that are no longer desired.
    for (const [consumerId, consumer] of [...peer.consumers]) {
      if (!desired.has(consumer.producerId)) {
        peer.consumers.delete(consumerId);
        try {
          consumer.close();
        } catch {
          /* noop */
        }
        this.emit('consumer:closed', peer, consumerId);
      }
    }

    // Create missing consumers.
    for (const [producerId, producer] of desired) {
      const existing = [...peer.consumers.values()].find((c) => c.producerId === producerId);
      if (existing) continue;
      try {
        const consumer = await peer.recvTransport.consume({
          producerId,
          rtpCapabilities: peer.rtpCapabilities,
          paused: false,
        });
        peer.consumers.set(consumer.id, consumer);

        consumer.on('@close', () => {
          peer.consumers.delete(consumer.id);
          this.emit('consumer:closed', peer, consumer.id);
        });
        consumer.on('producerclose', () => {
          peer.consumers.delete(consumer.id);
          this.emit('consumer:closed', peer, consumer.id);
        });
        consumer.on('producerpause', () => this.emit('consumer:paused', peer, consumer.id));
        consumer.on('producerresume', () => this.emit('consumer:resumed', peer, consumer.id));

        const ownerId = this.producerPeer.get(producer.id) ?? '';
        this.emit('consumer:new', peer, consumer, producer, ownerId);
      } catch (err) {
        logger.warn(
          `[room:${this.id}] failed to consume producer ${producerId} for peer ${peer.id}:`,
          (err as Error).message,
        );
      }
    }
  }

  // --- Misc ---------------------------------------------------------------

  addChat(message: ChatMessage): void {
    this.emit('chat', message);
  }

  async dump(): Promise<unknown> {
    const peers = [];
    for (const p of this.peers.values()) {
      const producers = [];
      for (const prod of p.producers.values()) {
        let stats: unknown = null;
        try {
          const s = await prod.getStats();
          const rtp = s[0];
          stats = rtp
            ? { type: rtp.type, byteCount: rtp.byteCount, packetCount: rtp.packetCount, bitrate: rtp.bitrate }
            : null;
        } catch {
          /* noop */
        }
        producers.push({
          id: prod.id,
          kind: prod.kind,
          mediaType: prod.appData.mediaType,
          paused: prod.paused,
          stats,
        });
      }
      peers.push({
        id: p.id,
        sendTransport: p.sendTransport
          ? { dtls: p.sendTransport.dtlsState, ice: p.sendTransport.iceState }
          : null,
        recvTransport: p.recvTransport
          ? { dtls: p.recvTransport.dtlsState, ice: p.recvTransport.iceState }
          : null,
        producers,
        consumers: [...p.consumers.values()].map((c) => ({
          id: c.id,
          producerId: c.producerId,
          kind: c.kind,
        })),
      });
    }
    return { id: this.id, peerCount: this.peers.size, peers };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.recomputeTimer) clearTimeout(this.recomputeTimer);
    for (const peer of this.peers.values()) peer.close();
    this.peers.clear();
    try {
      this.router?.close();
    } catch {
      /* noop */
    }
    this.emit('closed');
    this.removeAllListeners();
  }
}