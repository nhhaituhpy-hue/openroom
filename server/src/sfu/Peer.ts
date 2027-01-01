import type * as mediasoup from 'mediasoup';
import type { PeerPublic, PeerRole } from '../types.js';

/**
 * A connected participant. Holds its transports, producers (what it sends)
 * and consumers (what it receives). One Peer per socket connection.
 *
 * Roles:
 *   - 'host'  — can produce media immediately and manage the room.
 *   - 'guest' — joins listen-only; must be granted `canSpeak` (via a
 *               raise-hand approval) before producing audio/video.
 */
export class Peer {
  assistant = false;

  public readonly id: string;
  public readonly displayName: string;
  public role: PeerRole;
  public email: string;
  public canSpeak: boolean;
  public speakEpoch = 0;
  // This ID correlates decisions and capture with one request, not a credential.
  public shareId: string | null = null;
  public shareApproved = false;
  public handRaised = false;
  public handRaisedAt = 0;
  public readonly joinedAt = Date.now();

  public rtpCapabilities: mediasoup.types.RtpCapabilities | null = null;
  public sendTransport: mediasoup.types.WebRtcTransport | null = null;
  public recvTransport: mediasoup.types.WebRtcTransport | null = null;

  public readonly producers = new Map<string, mediasoup.types.Producer>();
  public readonly consumers = new Map<string, mediasoup.types.Consumer>();

  // null follows the normal stage; [] is a gallery page without cameras.
  public gallery: string[] | null = null;

  // 'listen' stops camera video for this viewer only; audio and screen share
  // keep arriving and nobody else's forwarding changes.
  public receiveMode: 'all' | 'listen' = 'all';

  // Updated by the audioLevelObserver.
  public lastAudioLevel = -127;
  public lastVolumeAt = 0;
  // Last time this peer was loud enough to count as speaking (0 = never).
  public lastSpokeAt = 0;
  // Last time this peer had an active microphone producer (grace window for flushing final caption on mute).
  public lastAudioActiveAt = 0;

  public closed = false;

  constructor(id: string, displayName: string, role: PeerRole = 'guest', email = '') {
    this.id = id;
    this.displayName = displayName;
    this.role = role;
    this.email = email;
    this.canSpeak = role === 'host';
  }

  get audioProducer(): mediasoup.types.Producer | undefined {
    for (const p of this.producers.values()) {
      if (p.kind === 'audio' && p.appData.mediaType !== 'screen') return p;
    }
    return undefined;
  }

  get videoProducer(): mediasoup.types.Producer | undefined {
    for (const p of this.producers.values()) {
      if (p.kind === 'video' && p.appData.mediaType !== 'screen') return p;
    }
    return undefined;
  }

  get screenProducer(): mediasoup.types.Producer | undefined {
    for (const p of this.producers.values()) {
      if (p.appData.mediaType === 'screen') return p;
    }
    return undefined;
  }

  public clearShare(): void {
    this.shareId = null;
    this.shareApproved = false;
  }

  public mayPublish(kind: 'audio' | 'video', data: Record<string, unknown>): boolean {
    if (this.closed || !this.canSpeak) return false;
    if (this.role === 'host') return true;
    if (data.mediaType === 'screen') {
      return kind === 'video' && this.shareApproved && !!this.shareId &&
        data.shareId === this.shareId && !this.screenProducer;
    }
    return data.mediaType === (kind === 'audio' ? 'mic' : 'webcam');
  }

  public mayEmitCaption(now = Date.now()): boolean {
    if (this.closed || !this.canSpeak) return false;
    const mic = this.audioProducer;
    if (!mic || mic.closed) return false;
    if (!mic.paused) return true;
    return this.lastAudioActiveAt > 0 && now - this.lastAudioActiveAt <= 2000;
  }

  public publicInfo(): PeerPublic {
    return {
      id: this.id,
      displayName: this.displayName,
      role: this.role,
      canSpeak: this.canSpeak,
      shareId: this.shareId,
      shareApproved: this.shareApproved,
      handRaised: this.handRaised,
      handRaisedAt: this.handRaisedAt,
      joinedAt: this.joinedAt,
      hasAudio: !!this.audioProducer && !this.audioProducer.paused,
      hasVideo: !!this.videoProducer && !this.videoProducer.paused,
      hasScreen: !!this.screenProducer,
    };
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    this.releaseMedia();
  }

  public mediaEpoch = 0;
  public releaseMedia(): void {
    this.mediaEpoch++;
    this.lastAudioActiveAt = 0;
    this.clearShare();
    this.gallery = null;
    for (const p of this.producers.values()) {
      try {
        p.close();
      } catch {
        /* noop */
      }
    }
    for (const c of this.consumers.values()) {
      try {
        c.close();
      } catch {
        /* noop */
      }
    }
    this.producers.clear();
    this.consumers.clear();
    try {
      this.sendTransport?.close();
    } catch {
      /* noop */
    }
    try {
      this.recvTransport?.close();
    } catch {
      /* noop */
    }
    this.sendTransport = null;
    this.recvTransport = null;
  }
}