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
  public readonly id: string;
  public readonly displayName: string;
  public role: PeerRole;
  public email: string;
  public canSpeak: boolean;
  public handRaised = false;
  public handRaisedAt = 0;
  public readonly joinedAt = Date.now();

  public rtpCapabilities: mediasoup.types.RtpCapabilities | null = null;
  public sendTransport: mediasoup.types.WebRtcTransport | null = null;
  public recvTransport: mediasoup.types.WebRtcTransport | null = null;

  public readonly producers = new Map<string, mediasoup.types.Producer>();
  public readonly consumers = new Map<string, mediasoup.types.Consumer>();

  // Updated by the audioLevelObserver.
  public lastAudioLevel = -127;
  public lastVolumeAt = 0;
  // Last time this peer was loud enough to count as speaking (0 = never).
  public lastSpokeAt = 0;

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

  public publicInfo(): PeerPublic {
    return {
      id: this.id,
      displayName: this.displayName,
      role: this.role,
      canSpeak: this.canSpeak,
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