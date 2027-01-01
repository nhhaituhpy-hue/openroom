import { EventEmitter } from 'node:events';
import * as mediasoup from 'mediasoup';
import { config, mediaCodecs } from '../config.js';
import { logger } from '../logger.js';
import { Peer } from './Peer.js';
import { AUDIO_EXPAND_STABLE_MS, adaptiveAudioLimit, audioLimitRank } from './audioPolicy.js';
import type { ChatMessage } from '../types.js';

/**
 * A meeting room: one mediasoup Router plus the peers in it.
 *
 * The forwarding strategy is the heart of OpenRoom's 500-participant target.
 * Instead of meshing every video to every peer (O(N^2), impossible at 500),
 * the SFU selectively forwards:
 *   - audio  : the top-N loudest speakers (default 3)
 *   - video  : a "stage" of up to M cameras (default 6), plus any screen share
 * The stage is sticky: a camera stays forwarded while its owner is quiet and is
 * only replaced when someone off stage starts speaking and every slot is taken
 * (the longest-silent guest goes; a host's camera is never replaced). Free slots
 * are filled with any camera that is on, so a silent room still sees faces.
 * Every participant always sees their own local preview client-side.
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
  private readonly startingScreens = new WeakSet<Peer>();
  private readonly producerPeer = new Map<string, string>(); // producerId -> peerId
  private readonly speakerHold = new Map<string, number>(); // peerId -> activeUntil(ms)
  private dominantSpeakerId: string | null = null;
  private forwardedMics = new Set<string>();
  private lastSpeakerIds: string[] = [];
  // peerIds whose camera is forwarded, in stable slot order.
  private stage: string[] = [];
  // Next camera in line. People on stage do not receive their own camera, so
  // they get this one instead and see as many faces as everyone else.
  private stageBench: Peer | null = null;

  // Reuse the last shared selection when just one host changes pages. Do not
  // run speaker selection or touch any other viewer on a gallery request.
  private selection?: { audio: Peer[]; video: Peer[]; screens: Peer[]; bench: Peer | null };

  // A page or adaptive audio change can happen while transport.consume() is
  // still in flight. Every peer has a current desired set so a late result
  // cannot resurrect a closed or revoked stream.
  private readonly desiredTargets = new WeakMap<Peer, Map<string, mediasoup.types.Producer>>();
  // Producer IDs currently being consumed on a transport so concurrent recomputes
  // do not launch duplicate worker consume() IPC calls for the same producer.
  private readonly pendingConsume = new WeakMap<mediasoup.types.WebRtcTransport, Set<string>>();
  // Steady-state forwarding snapshot per peer so unchanged recomputes skip scanning consumers.
  private readonly appliedForwarding = new WeakMap<Peer, {
    key: string;
    receiver: mediasoup.types.WebRtcTransport;
    count: number;
    mode: Peer['receiveMode'];
  }>();

  // Adaptive audio budget and the delayed expansion timer. null means all
  // eligible microphones are forwarded (rooms up to ten admitted peers).
  private audioLimit: number | null = null;
  private pendingAudioLimit: number | null | undefined = undefined;
  private audioTierSince = 0;
  private audioTierTimer?: NodeJS.Timeout;

  private closed = false;
  private idleTimer?: NodeJS.Timeout;
  private recomputeTimer: ReturnType<typeof setTimeout> | null = null;
  private recheckTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(id: string) {
    super();
    this.id = id;
  }

  get peerCount(): number {
    return this.peers.size;
  }

  /** Current speaking set and dominant speaker, for peers that join mid-meeting. */
  get speakerState(): { speakers: string[]; dominant: string | null } {
    return { speakers: this.lastSpeakerIds, dominant: this.dominantSpeakerId };
  }

  async init(worker: mediasoup.types.Worker): Promise<void> {
    this.router = await worker.createRouter({ mediaCodecs });

    this.audioLevelObserver = await this.router.createAudioLevelObserver({
      maxEntries: 20,
      threshold: config.audioLevelThreshold - 20,
      interval: 400,
    });
    this.audioLevelObserver.on('volumes', (volumes) => this.onVolumes(volumes));
    // Everyone went quiet: no more 'volumes' events will arrive to clear the speakers.
    this.audioLevelObserver.on('silence', () => this.scheduleRecompute());

    this.activeSpeakerObserver = await this.router.createActiveSpeakerObserver({ interval: 800 });
    this.activeSpeakerObserver.on('dominantspeaker', ({ producer }) =>
      this.onDominantSpeaker(producer),
    );
    // All pending joins can fail after sharing this router's creation.
    this.scheduleIdleClose();
  }

  // --- Peer lifecycle ----------------------------------------------------

  addPeer(peer: Peer): void {
    if (this.closed) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    this.peers.set(peer.id, peer);
    // The signaling layer announces the join as a single `peerJoined`; the full
    // roster is only rebroadcast when someone's state changes.
    this.emit('peer:joined', peer);
    // A listener changes the adaptive room size even before it has a transport.
    this.scheduleRecompute();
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
    this.scheduleRecompute();

    if (this.peers.size === 0) this.scheduleIdleClose();
  }

  private scheduleIdleClose(): void {
    this.idleTimer = setTimeout(() => {
      if (this.peers.size === 0) this.close();
    }, 30_000);
    this.idleTimer.unref();
  }

  // --- Transports --------------------------------------------------------

  async createTransport(
    peer: Peer,
    direction: 'send' | 'recv',
  ): Promise<mediasoup.types.WebRtcTransport> {
    const epoch = peer.mediaEpoch;
    const transport = await this.router.createWebRtcTransport({
      listenInfos: [
        { protocol: 'udp', ip: '0.0.0.0', announcedAddress: config.announcedIp },
        { protocol: 'tcp', ip: '0.0.0.0', announcedAddress: config.announcedIp },
      ],
      enableUdp: true,
      enableTcp: true,
      preferUdp: true,
      initialAvailableOutgoingBitrate: 1_500_000,
    });

    if (epoch !== peer.mediaEpoch || peer.closed || (direction === 'send' ? peer.sendTransport : peer.recvTransport)) {
      transport.close();
      throw new Error('transport no longer needed');
    }
    if (direction === 'send') {
      peer.sendTransport = transport;
      if (typeof transport.setMaxIncomingBitrate === 'function') {
        transport.setMaxIncomingBitrate(5_000_000).catch(() => {});
      }
    } else {
      peer.recvTransport = transport;
      this.appliedForwarding.delete(peer);
    }

    transport.on('@close', () => {
      if (peer.sendTransport === transport) peer.sendTransport = null;
      if (peer.recvTransport === transport) {
        peer.recvTransport = null;
        this.appliedForwarding.delete(peer);
      }
    });

    if (direction === 'recv') this.scheduleRecompute();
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
    if (transport === peer.recvTransport) {
      this.appliedForwarding.delete(peer);
      this.scheduleRecompute();
    }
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

    if (!peer.mayPublish(kind, appData)) throw new Error('not-authorized');
    const speakEpoch = peer.speakEpoch;
    const guestScreen = peer.role === 'guest' && appData.mediaType === 'screen';
    if (guestScreen && this.startingScreens.has(peer)) throw new Error('not-authorized');
    if (guestScreen) this.startingScreens.add(peer);
    let producer: mediasoup.types.Producer;
    try {
      producer = await transport.produce({
        kind,
        rtpParameters,
        appData,
        ...(kind === 'video' ? { keyFrameRequestDelay: 500 } : {}),
      });
    } catch (err) {
      if (guestScreen && peer.shareId === appData.shareId) {
        peer.clearShare();
        this.emit('peer:updated', peer);
      }
      throw err;
    } finally {
      if (guestScreen) this.startingScreens.delete(peer);
    }
    // A revoke/regrant, competing screen, or break may win while the worker runs.
    if (speakEpoch !== peer.speakEpoch || !peer.mayPublish(kind, appData) ||
        transport !== peer.sendTransport || transport.closed) {
      producer.close();
      throw new Error('send cancelled');
    }
    if (appData.mediaType === 'mic' || appData.mediaType === 'webcam') {
      for (const existing of [...peer.producers.values()]) {
        if (existing.closed || existing.appData.mediaType !== appData.mediaType) continue;
        try { existing.close(); } catch { /* noop */ }
      }
    }
    peer.producers.set(producer.id, producer);
    this.producerPeer.set(producer.id, peer.id);

    if (kind === 'audio') {
      this.audioLevelObserver.addProducer({ producerId: producer.id }).catch(() => {});
      this.activeSpeakerObserver.addProducer({ producerId: producer.id }).catch(() => {});
    }

    // A resumed or replacement mic must not reclaim a slot on an old sample.
    const forgetLevel = () => {
      if (kind !== 'audio' || peer.audioProducer !== producer) return;
      peer.lastAudioLevel = -127;
      peer.lastVolumeAt = 0;
      this.speakerHold.delete(peer.id);
      this.forwardedMics.delete(producer.id);
    };
    producer.observer.on('pause', () => {
      forgetLevel();
      this.scheduleRecompute();
    });
    producer.observer.on('resume', () => this.scheduleRecompute());

    // Includes transport closure as well as explicit producer.close().
    producer.observer.on('close', () => {
      if (guestScreen) peer.clearShare();
      forgetLevel();
      peer.producers.delete(producer.id);
      this.producerPeer.delete(producer.id);
      if (kind === 'audio') {
        this.audioLevelObserver.removeProducer({ producerId: producer.id }).catch(() => {});
        this.activeSpeakerObserver.removeProducer({ producerId: producer.id }).catch(() => {});
      }
      this.emit('producer:closed', peer, producer.id);
      this.emit('peer:updated', peer);
      this.scheduleRecompute();
    });

    this.emit('peer:updated', peer);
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
      if (!peer || producer.closed || producer.paused || peer.audioProducer !== producer) continue;
      peer.lastAudioLevel = volume;
      peer.lastVolumeAt = now;
      if (volume >= config.audioLevelThreshold) {
        this.speakerHold.set(peerId, now + config.speakerHoldMs);
        peer.lastSpokeAt = now;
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

  /**
   * Pick whose camera is forwarded. Slots are kept stable so tiles do not
   * shuffle on every syllable: see the class comment for the rules.
   */
  private updateStage(speakers: Peer[]): Peer[] {
    const max = config.activeSpeakerVideoCount;
    const hasCamera = (p: Peer | undefined): p is Peer =>
      !!p && !p.closed && !!p.videoProducer && !p.videoProducer.closed && !p.videoProducer.paused;

    this.stage = this.stage.filter((id) => hasCamera(this.peers.get(id)));
    const onStage = new Set(this.stage);
    const speaking = new Set(speakers.map((p) => p.id));

    const claimSlot = (candidateId: string): boolean => {
      if (this.stage.length < max) {
        this.stage.push(candidateId);
        onStage.add(candidateId);
        return true;
      }
      let victim = -1;
      let best = Infinity;
      this.stage.forEach((id, i) => {
        const p = this.peers.get(id)!;
        // The teacher stays visible however long they listen.
        if (speaking.has(id) || p.role === 'host') return;
        if (p.lastSpokeAt < best) {
          best = p.lastSpokeAt;
          victim = i;
        }
      });
      if (victim === -1) return false; // every slot is a host or someone who is talking
      onStage.delete(this.stage[victim]);
      this.stage[victim] = candidateId;
      onStage.add(candidateId);
      return true;
    };

    // 1. Someone off stage is speaking: give them a slot.
    for (const sp of speakers) {
      if (!hasCamera(sp) || onStage.has(sp.id)) continue;
      if (!claimSlot(sp.id)) break;
    }

    // 2. An off-stage host with an active camera always gets priority over silent guests.
    const offStageHosts = [...this.peers.values()]
      .filter((p) => p.role === 'host' && hasCamera(p) && !onStage.has(p.id))
      .sort((a, b) => a.joinedAt - b.joinedAt);
    for (const host of offStageHosts) {
      if (!claimSlot(host.id)) break;
    }

    // 3. Fill free slots: hosts, then recent speakers, then join order.
    const rest = [...this.peers.values()]
      .filter((p) => hasCamera(p) && !onStage.has(p.id))
      .sort(
        (a, b) =>
          Number(b.role === 'host') - Number(a.role === 'host') ||
          b.lastSpokeAt - a.lastSpokeAt ||
          a.joinedAt - b.joinedAt,
      );
    while (this.stage.length < max && rest.length) this.stage.push(rest.shift()!.id);
    this.stageBench = rest[0] ?? null;

    return this.stage.map((id) => this.peers.get(id)!);
  }

  // --- Forwarding --------------------------------------------------------

  private scheduleRecompute(): void {
    if (this.recomputeTimer || this.closed) return;
    this.recomputeTimer = setTimeout(() => {
      this.recomputeTimer = null;
      void this.recompute();
    }, 150);
  }

  private clearAudioTierTimer(): void {
    if (this.audioTierTimer) clearTimeout(this.audioTierTimer);
    this.audioTierTimer = undefined;
  }

  private scheduleAudioTierTimer(): void {
    if (this.audioTierTimer || this.closed) return;
    const remaining = Math.max(0, AUDIO_EXPAND_STABLE_MS - (Date.now() - this.audioTierSince));
    this.audioTierTimer = setTimeout(() => {
      this.audioTierTimer = undefined;
      this.scheduleRecompute();
    }, remaining);
    this.audioTierTimer.unref?.();
  }

  private updateAudioLimit(now = Date.now()): void {
    if (config.audioPolicy !== 'adaptive' || config.forwardPolicy === 'all') {
      this.audioLimit = null;
      this.pendingAudioLimit = undefined;
      this.clearAudioTierTimer();
      return;
    }
    const target = adaptiveAudioLimit(this.peers.size);
    if (target === this.audioLimit) {
      this.pendingAudioLimit = undefined;
      this.clearAudioTierTimer();
      return;
    }
    if (audioLimitRank(target) < audioLimitRank(this.audioLimit)) {
      // Shrinking or moving from unlimited to capped is immediate.
      this.audioLimit = target;
      this.pendingAudioLimit = undefined;
      this.clearAudioTierTimer();
      return;
    }
    // Growing waits for three stable seconds in the new tier.
    if (this.pendingAudioLimit !== target) {
      this.pendingAudioLimit = target;
      this.audioTierSince = now;
    }
    if (now - this.audioTierSince >= AUDIO_EXPAND_STABLE_MS) {
      this.audioLimit = target;
      this.pendingAudioLimit = undefined;
      this.clearAudioTierTimer();
      return;
    }
    this.scheduleAudioTierTimer();
  }

  private eligibleAudio(peer: Peer): boolean {
    const mic = peer.audioProducer;
    return !peer.closed && peer.canSpeak && !!mic && !mic.closed && !mic.paused;
  }

  // Retain an active microphone through near ties. Key by producer so a new
  // microphone cannot inherit priority after a revoke, break or reconnect.
  private selectAudio(speakers: Peer[]): Peer[] {
    const now = Date.now();
    const score = (peer: Peer): number => {
      const mic = peer.audioProducer;
      const recent = now - peer.lastVolumeAt < 800;
      const retained = recent && mic && this.forwardedMics.has(mic.id);
      return peer.lastAudioLevel + (retained ? 3 : 0);
    };
    if (config.audioPolicy === 'fixed') {
      // Keep raw volume order for the camera stage and speaker indicators.
      const selected = speakers.slice().sort((a, b) => score(b) - score(a))
        .slice(0, config.activeSpeakerAudioCount);
      this.forwardedMics = new Set(selected.map((peer) => peer.audioProducer!.id));
      return selected;
    }

    const limit = this.audioLimit;
    const eligible = [...this.peers.values()].filter((peer) => this.eligibleAudio(peer));
    if (limit === null) {
      // Small room: forward every valid microphone, regardless of loudness.
      const speakerOrder = new Map(speakers.map((peer, index) => [peer.id, index]));
      const selected = eligible.slice().sort((a, b) =>
        Number(b.role === 'host') - Number(a.role === 'host') ||
        (speakerOrder.get(a.id) ?? Infinity) - (speakerOrder.get(b.id) ?? Infinity) ||
        a.joinedAt - b.joinedAt);
      this.forwardedMics = new Set(selected.map((peer) => peer.audioProducer!.id));
      return selected;
    }

    const speakerOrder = new Map(speakers.map((peer, index) => [peer.id, index]));
    const hosts = eligible.filter((peer) => peer.role === 'host').sort((a, b) => {
      const ai = speakerOrder.get(a.id);
      const bi = speakerOrder.get(b.id);
      const aSpeaking = ai !== undefined;
      const bSpeaking = bi !== undefined;
      if (aSpeaking !== bSpeaking) return aSpeaking ? -1 : 1;
      if (aSpeaking && bSpeaking && ai !== bi) return ai - bi;
      return a.joinedAt - b.joinedAt;
    });
    const selected = hosts.slice(0, limit);
    if (selected.length < limit) {
      const chosen = new Set(selected.map((peer) => peer.id));
      const guests = speakers
        .filter((peer) => peer.role !== 'host' && !chosen.has(peer.id) && this.eligibleAudio(peer))
        .slice()
        .sort((a, b) => score(b) - score(a));
      selected.push(...guests.slice(0, limit - selected.length));
    }
    this.forwardedMics = new Set(selected.map((peer) => peer.audioProducer!.id));
    return selected;
  }

  private recompute(): void {
    if (this.closed || !this.router) return;
    this.updateAudioLimit();

    const speakers = this.getSpeakers();
    logger.debug(`[room:${this.id}] speakers:`, speakers.map((p) => p.id));

    const audioList =
      config.forwardPolicy === 'all'
        ? [...this.peers.values()].filter((p) => p.audioProducer && !p.audioProducer.closed)
        : this.selectAudio(speakers);

    const videoList =
      config.forwardPolicy === 'all'
        ? [...this.peers.values()].filter((p) => p.videoProducer && !p.videoProducer.closed && !p.videoProducer.paused)
        : this.updateStage(speakers);

    const screenList = [...this.peers.values()].filter((p) => p.screenProducer);

    // Who is speaking right now, as a set: sorted so that a change in loudness
    // order alone does not rebroadcast to the whole room.
    const speakerIds = speakers
      .slice(0, config.activeSpeakerVideoCount)
      .map((p) => p.id)
      .sort();
    if (speakerIds.join(',') !== this.lastSpeakerIds.join(',')) {
      this.lastSpeakerIds = speakerIds;
      this.emit('speakers', speakerIds);
    }
    // A speaker drops out when their hold expires, which no event announces.
    if (speakers.length && !this.recheckTimer) {
      this.recheckTimer = setTimeout(() => {
        this.recheckTimer = null;
        this.scheduleRecompute();
      }, config.speakerHoldMs + 100);
      this.recheckTimer.unref?.();
    }

    const bench = config.forwardPolicy === 'all' ? null : this.stageBench;
    const selectionKey = [
      audioList.map((p) => (p.audioProducer && !p.audioProducer.closed && !p.audioProducer.paused ? p.audioProducer.id : '')).filter(Boolean).join(','),
      videoList.map((p) => (p.videoProducer && !p.videoProducer.closed && !p.videoProducer.paused ? p.videoProducer.id : '')).filter(Boolean).join(','),
      bench?.videoProducer && !bench.videoProducer.closed && !bench.videoProducer.paused ? bench.videoProducer.id : '',
      screenList.map((p) => (p.screenProducer && !p.screenProducer.closed ? p.screenProducer.id : '')).filter(Boolean).join(','),
    ].join('|');
    this.selection = { audio: audioList, video: videoList, screens: screenList, bench };
    for (const peer of this.peers.values()) {
      void this.applyForwardingForPeer(peer, audioList, videoList, screenList, bench, selectionKey);
    }
  }

  setGallery(peer: Peer, ids: unknown): boolean {
    if (this.closed || peer.closed || peer.role !== 'host' || this.peers.get(peer.id) !== peer) return false;
    if (ids !== null) {
      if (!Array.isArray(ids) || ids.length > config.activeSpeakerVideoCount ||
          new Set(ids).size !== ids.length) return false;
      for (const id of ids) {
        const guest = typeof id === 'string' ? this.peers.get(id) : undefined;
        if (!guest || guest.closed || guest.role !== 'guest') return false;
      }
    }
    const prior = peer.gallery;
    if (prior === null && ids === null) return true;
    if (prior && ids && prior.length === ids.length && prior.every((id, i) => id === ids[i])) return true;
    peer.gallery = ids === null ? null : [...ids];
    this.appliedForwarding.delete(peer);
    const plan = this.selection;
    if (plan) void this.applyForwardingForPeer(peer, plan.audio, plan.video, plan.screens, plan.bench);
    return true;
  }

  /**
   * Stop or resume camera video for one viewer. Audio and screen share are
   * never touched, and every other peer keeps its current forwarding.
   */
  setReceiveMode(peer: Peer, mode: unknown): boolean {
    if (this.closed || peer.closed || this.peers.get(peer.id) !== peer) return false;
    if (mode !== 'all' && mode !== 'listen') return false;
    if (peer.receiveMode === mode) return true;
    peer.receiveMode = mode;
    this.appliedForwarding.delete(peer);
    const plan = this.selection;
    if (plan) void this.applyForwardingForPeer(peer, plan.audio, plan.video, plan.screens, plan.bench);
    return true;
  }

  private async applyForwardingForPeer(
    peer: Peer,
    audioList: Peer[],
    videoList: Peer[],
    screenList: Peer[],
    bench: Peer | null,
    selectionKey = '',
  ): Promise<void> {
    if (!peer.recvTransport || !peer.rtpCapabilities || peer.closed) return;

    const receiver = peer.recvTransport;
    if (receiver.closed) return;
    if (selectionKey && peer.gallery === null) {
      const prev = this.appliedForwarding.get(peer);
      if (
        prev &&
        prev.key === selectionKey &&
        prev.receiver === receiver &&
        prev.count === peer.consumers.size &&
        prev.mode === peer.receiveMode &&
        !this.pendingConsume.get(receiver)?.size
      ) {
        return;
      }
    }

    const desired = new Map<string, mediasoup.types.Producer>();

    for (const sp of audioList) {
      if (sp.id === peer.id) continue;
      const p = sp.audioProducer;
      if (p && !p.closed && !p.paused) desired.set(p.id, p);
    }
    if (peer.gallery) {
      videoList = peer.gallery.map(id => this.peers.get(id)).filter((p): p is Peer =>
        !!p && !p.closed && p.role === 'guest' && p.canSpeak && !p.videoProducer?.paused);
      bench = null;
    }
    if (peer.receiveMode === 'listen') {
      // Camera video is off by choice. Audio and the screen share above and
      // below stay in the desired set.
      videoList = [];
      bench = null;
    }
    let onStage = false;
    for (const vp of videoList) {
      if (vp.id === peer.id) {
        onStage = true;
        continue;
      }
      const p = vp.videoProducer;
      if (p && !p.closed && !p.paused) desired.set(p.id, p);
    }
    if (onStage && bench) {
      const p = bench.videoProducer;
      if (p && !p.closed && !p.paused) desired.set(p.id, p);
    }
    for (const sp of screenList) {
      if (sp.id === peer.id) continue;
      const p = sp.screenProducer;
      if (p && !p.closed) desired.set(p.id, p);
    }

    this.desiredTargets.set(peer, desired);

    // Close consumers that are no longer desired and index remaining producers.
    const existing = new Set<string>();
    for (const [consumerId, consumer] of [...peer.consumers]) {
      if (!desired.has(consumer.producerId)) {
        peer.consumers.delete(consumerId);
        try {
          consumer.close();
        } catch {
          /* noop */
        }
        this.emit('consumer:closed', peer, consumerId);
      } else {
        existing.add(consumer.producerId);
      }
    }

    let pending = this.pendingConsume.get(receiver);
    if (!pending) {
      pending = new Set<string>();
      this.pendingConsume.set(receiver, pending);
    }

    const missing: [string, mediasoup.types.Producer][] = [];
    for (const entry of desired) {
      const [producerId] = entry;
      if (existing.has(producerId) || pending.has(producerId)) continue;
      pending.add(producerId);
      missing.push(entry);
    }
    if (!missing.length) {
      if (selectionKey && peer.gallery === null && !peer.closed && peer.recvTransport === receiver && !pending.size) {
        this.appliedForwarding.set(peer, { key: selectionKey, receiver, count: peer.consumers.size, mode: peer.receiveMode });
      } else {
        this.appliedForwarding.delete(peer);
      }
      return;
    }

    const rtpCapabilities = peer.rtpCapabilities;
    let failed = false;
    // Pipeline missing consume() requests concurrently so multi-camera pages
    // subscribe without waiting on N sequential worker round-trips.
    await Promise.all(
      missing.map(async ([producerId, producer]) => {
        try {
          if (receiver.closed || !this.desiredTargets.get(peer)?.has(producerId)) return;
          const isVideo = producer.kind === 'video';
          const isWebcam = isVideo && producer.appData?.mediaType !== 'screen';
          // Start video consumers paused so the client attaches its receiver and
          // chooses the right simulcast layer before requesting a single keyframe.
          const consumer = await receiver.consume({
            producerId,
            rtpCapabilities,
            paused: isVideo,
            appData: producer.appData,
            ...(isWebcam ? { preferredLayers: { spatialLayer: 0, temporalLayer: 2 } } : {}),
          });
          if (receiver !== peer.recvTransport || receiver.closed || peer.closed || producer.closed ||
              !this.desiredTargets.get(peer)?.has(producerId) ||
              [...peer.consumers.values()].some(c => c.producerId === producerId)) {
            consumer.close();
            return;
          }
          peer.consumers.set(consumer.id, consumer);
          if (isVideo && !isWebcam && typeof consumer.setPriority === 'function') {
            consumer.setPriority(3).catch(() => {});
          }

          consumer.on('@close', () => {
            this.appliedForwarding.delete(peer);
            peer.consumers.delete(consumer.id);
            this.emit('consumer:closed', peer, consumer.id);
          });
          consumer.on('producerclose', () => {
            this.appliedForwarding.delete(peer);
            peer.consumers.delete(consumer.id);
            this.emit('consumer:closed', peer, consumer.id);
          });
          consumer.on('producerpause', () => this.emit('consumer:paused', peer, consumer.id));
          consumer.on('producerresume', () => this.emit('consumer:resumed', peer, consumer.id));

          const ownerId = this.producerPeer.get(producer.id) ?? '';
          this.emit('consumer:new', peer, consumer, producer, ownerId);
        } catch (err) {
          failed = true;
          logger.warn(
            `[room:${this.id}] failed to consume producer ${producerId} for peer ${peer.id}:`,
            (err as Error).message,
          );
        } finally {
          pending.delete(producerId);
        }
      }),
    );
    if (
      selectionKey &&
      peer.gallery === null &&
      !failed &&
      !peer.closed &&
      peer.recvTransport === receiver &&
      this.desiredTargets.get(peer) === desired &&
      !pending.size
    ) {
      this.appliedForwarding.set(peer, { key: selectionKey, receiver, count: peer.consumers.size, mode: peer.receiveMode });
    } else {
      this.appliedForwarding.delete(peer);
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
          const rtp = s.find(entry => entry.type === 'inbound-rtp');
          stats = rtp
            ? { type: rtp.type, byteCount: rtp.bytesReceived, packetCount: rtp.packetsReceived, bitrate: rtp.recvBitrate }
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
        receiveMode: p.receiveMode,
        producers,
        consumers: [...p.consumers.values()].map((c) => ({
          id: c.id,
          producerId: c.producerId,
          kind: c.kind,
          paused: c.paused,
          producerPaused: c.producerPaused,
          preferredLayers: c.preferredLayers ?? null,
          currentLayers: c.currentLayers ?? null,
          score: c.score ?? null,
        })),
      });
    }
    return { id: this.id, peerCount: this.peers.size, peers };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.idleTimer);
    if (this.recomputeTimer) clearTimeout(this.recomputeTimer);
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.clearAudioTierTimer();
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