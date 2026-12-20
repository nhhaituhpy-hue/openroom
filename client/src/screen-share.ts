import type { types } from 'mediasoup-client';

/** A grant never opens the picker. Only start(), called from a click, can do that. */
export class ScreenShare {
  private grant?: { id: string | null };
  private track?: MediaStreamTrack;
  private finish?: () => void;
  producer: types.Producer | null = null;

  get busy(): boolean { return !!this.finish; }

  allow(shareId: string | null): void {
    this.reset();
    this.grant = { id: shareId }; // null is the host's direct share
  }

  reset(): void {
    this.grant = this.finish = undefined;
    if (this.track) {
      this.track.onended = null;
      this.track.stop();
      this.track = undefined;
    }
    this.producer?.close();
    this.producer = null;
  }

  stop(): void { this.finish?.(); }

  async start(
    capture: () => Promise<MediaStreamTrack>,
    publish: (track: MediaStreamTrack, shareId: string | null) => Promise<types.Producer>,
    ended: (shareId: string | null, producerId?: string) => void,
  ): Promise<void> {
    const grant = this.grant;
    if (!grant || this.busy) return;
    const finish = this.finish = () => {
      if (grant !== this.grant) return;
      const id = this.producer?.id;
      this.reset();
      ended(grant.id, id);
    };
    try {
      const track = await capture();
      if (grant !== this.grant) return track.stop();
      this.track = track;
      track.onended = finish;
      if (track.readyState === 'ended') return finish();
      const producer = await publish(track, grant.id);
      if (grant !== this.grant) {
        producer.close();
        // A host has no request ID to cancel while produce is in flight.
        if (!grant.id) ended(null, producer.id);
        return;
      }
      this.producer = producer;
    } catch {
      finish(); // denied picker or failed publication: never reuse this grant
    }
  }
}
