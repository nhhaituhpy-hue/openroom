import type * as mediasoup from 'mediasoup';
import type { PeerPublic } from '../types.js';

/**
 * A connected participant. Holds its transports, producers (what it sends)
 * and consumers (what it receives). One Peer per socket connection.
 */
export class Peer {
  public readonly id: string;
  public readonly displayName: string;

  public rtpCapabilities: mediasoup.types.RtpCapabilities | null = null;
  public sendTransport: mediasoup.types.WebRtcTransport | null = null;
  public recvTransport: mediasoup.types.WebRtcTransport | null = null;

  public readonly producers = new Map<string, mediasoup.types.Producer>();
  public readonly consumers = new Map<string, mediasoup.types.Consumer>();

  // Updated by the audioLevelObserver.
  public lastAudioLevel = -127;
  public lastVolumeAt = 0;

  public closed = false;

  constructor(id: string, displayName: string) {
    this.id = id;
    this.displayName = displayName;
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
      hasAudio: !!this.audioProducer && !this.audioProducer.paused,
      hasVideo: !!this.videoProducer && !this.videoProducer.paused,
      hasScreen: !!this.screenProducer,
    };
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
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