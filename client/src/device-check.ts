// Optional pre-join device check. Everything here stays in this tab: it never
// joins a room, publishes media or changes the devices the meeting uses later.

export interface DeviceCheckDeps {
  /** Translate an i18n key (see client/src/i18n.ts). */
  t: (key: string) => string;
  /** AudioContext factory; undefined uses the browser default, null disables audio. */
  createAudioContext?: (() => AudioContext) | null;
  /** Media capture; undefined uses navigator.mediaDevices, null reports unsupported. */
  media?: Pick<MediaDevices, 'getUserMedia'> | null;
  /** Frame scheduler for the microphone meter. */
  requestFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
  /** Milliseconds before the test sound is treated as finished. */
  toneFallbackMs?: number;
}

type StatusState = '' | 'busy' | 'ok' | 'warn' | 'error';

export type MediaErrorKind = 'denied' | 'missing' | 'busy' | 'unsupported' | 'other';

const TONE_FALLBACK_MS = 900;

interface Tone {
  ctx: AudioContext;
  osc: OscillatorNode;
  gain: GainNode;
  timer?: ReturnType<typeof setTimeout>;
  ended: boolean;
}

interface MicSession {
  stream: MediaStream;
  track: MediaStreamTrack;
  ctx: AudioContext;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  samples: Uint8Array<ArrayBuffer>;
  frame: number;
  onEnded: () => void;
}

/** Map a getUserMedia rejection to the guidance the dialog can offer. */
export function classifyMediaError(err: unknown): MediaErrorKind {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'busy';
  if (name === 'TypeError' || name === 'NotSupportedError') return 'unsupported';
  return 'other';
}

/** Time-domain PCM (0–255, silence at 128) to a 0–100 meter level. */
export function levelPercent(samples: ArrayLike<number>): number {
  if (!samples || !samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const d = (samples[i] - 128) / 128;
    sum += d * d;
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(100, Math.round(rms * 300));
}

export class DeviceCheck {
  private readonly dialog: HTMLDialogElement | null;
  private readonly openButton: HTMLButtonElement | null;
  private readonly closeButtons: HTMLElement[];
  private readonly speakerButton: HTMLButtonElement | null;
  private readonly speakerStatus: HTMLElement | null;
  private readonly speakerAsk: HTMLElement | null;
  private readonly speakerYes: HTMLButtonElement | null;
  private readonly speakerNo: HTMLButtonElement | null;
  private readonly micButton: HTMLButtonElement | null;
  private readonly micStatus: HTMLElement | null;
  private readonly micMeter: HTMLElement | null;
  private readonly micBar: HTMLElement | null;
  private readonly doc: Document;
  private readonly deps: DeviceCheckDeps;
  private generation = 0;
  private tone?: Tone;
  private mic?: MicSession;

  constructor(doc: Document, deps: DeviceCheckDeps) {
    this.doc = doc;
    this.deps = deps;
    const q = <T extends HTMLElement>(id: string): T | null => doc.querySelector<T>('#' + id);
    this.dialog = q<HTMLDialogElement>('device-check-dialog');
    this.openButton = q<HTMLButtonElement>('device-check-open');
    this.closeButtons = [q('device-check-x'), q('device-check-done')].filter((el): el is HTMLElement => !!el);
    this.speakerButton = q<HTMLButtonElement>('dc-speaker');
    this.speakerStatus = q('dc-speaker-status');
    this.speakerAsk = q('dc-speaker-ask');
    this.speakerYes = q<HTMLButtonElement>('dc-speaker-yes');
    this.speakerNo = q<HTMLButtonElement>('dc-speaker-no');
    this.micButton = q<HTMLButtonElement>('dc-mic');
    this.micStatus = q('dc-mic-status');
    this.micMeter = q('dc-mic-meter');
    this.micBar = q('dc-mic-bar');

    this.openButton?.addEventListener('click', () => this.open());
    for (const button of this.closeButtons) button.addEventListener('click', () => this.close());
    // Esc closes a modal dialog natively; clean up whichever way it closes.
    this.dialog?.addEventListener('close', () => this.stopAll());
    this.speakerButton?.addEventListener('click', () => this.playTone());
    this.speakerYes?.addEventListener('click', () => this.answer(true));
    this.speakerNo?.addEventListener('click', () => this.answer(false));
    this.micButton?.addEventListener('click', () => {
      if (this.mic || this.micStatus?.dataset.i18n === 'deviceCheck.mic.starting') this.stopMic();
      else this.startMic();
    });
  }

  /** True while the modal dialog is showing. */
  get isOpen(): boolean {
    return !!this.dialog?.open;
  }

  open(): void {
    const dialog = this.dialog;
    if (!dialog || dialog.open) return;
    this.stopAll();
    dialog.showModal();
    this.speakerButton?.focus();
  }

  close(): void {
    this.stopAll();
    if (this.dialog?.open) this.dialog.close();
  }

  /** Stop every running check and clear its feedback. Safe to call repeatedly. */
  stopAll(): void {
    this.generation++;
    this.stopTone();
    this.hideAsk();
    this.clearStatus(this.speakerStatus);
    this.stopMic();
  }

  // ---- speaker -----------------------------------------------------------

  private audioFactory(): (() => AudioContext) | null {
    return this.deps.createAudioContext === undefined
      ? (() => new AudioContext())
      : this.deps.createAudioContext;
  }

  private playTone(): void {
    this.stopTone();
    this.hideAsk();
    const make = this.audioFactory();
    if (!make) {
      this.setStatus(this.speakerStatus, 'deviceCheck.speaker.error', 'error');
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = make();
    } catch {
      this.setStatus(this.speakerStatus, 'deviceCheck.speaker.error', 'error');
      return;
    }
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 523.25;
      gain.gain.value = 0.0001;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const start = ctx.currentTime;
      gain.gain.exponentialRampToValueAtTime(0.08, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      osc.start(start);
      osc.stop(start + 0.45);
      void ctx.resume().catch(() => {});
      const tone: Tone = { ctx, osc, gain, ended: false };
      this.tone = tone;
      this.setStatus(this.speakerStatus, 'deviceCheck.speaker.playing', 'busy');
      osc.onended = () => this.toneFinished(tone);
      // Some browsers pause audio until the tab is interacted with; never leave
      // the dialog waiting for an event that may not arrive.
      tone.timer = setTimeout(() => this.toneFinished(tone), this.deps.toneFallbackMs ?? TONE_FALLBACK_MS);
    } catch {
      try {
        void ctx.close().catch(() => {});
      } catch {
        /* already closed */
      }
      this.setStatus(this.speakerStatus, 'deviceCheck.speaker.error', 'error');
    }
  }

  private toneFinished(tone: Tone): void {
    if (this.tone !== tone || tone.ended) return;
    tone.ended = true;
    if (tone.timer) clearTimeout(tone.timer);
    this.tone = undefined;
    this.releaseTone(tone);
    // The question lives in the answer row, beside the Yes/No buttons.
    this.clearStatus(this.speakerStatus);
    if (this.speakerAsk) this.speakerAsk.hidden = false;
  }

  private stopTone(): void {
    const tone = this.tone;
    if (!tone) return;
    this.tone = undefined;
    tone.ended = true;
    if (tone.timer) clearTimeout(tone.timer);
    try {
      tone.osc.onended = null;
      tone.osc.stop();
    } catch {
      /* already stopped */
    }
    this.releaseTone(tone);
  }

  private releaseTone(tone: Tone): void {
    try {
      tone.osc.disconnect();
      tone.gain.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      void tone.ctx.close().catch(() => {});
    } catch {
      /* already closed */
    }
  }

  private answer(heard: boolean): void {
    if (!this.speakerAsk || this.speakerAsk.hidden) return;
    this.hideAsk();
    this.setStatus(
      this.speakerStatus,
      heard ? 'deviceCheck.speaker.ok' : 'deviceCheck.speaker.fail',
      heard ? 'ok' : 'warn',
    );
  }

  private hideAsk(): void {
    if (this.speakerAsk) this.speakerAsk.hidden = true;
  }

  // ---- microphone --------------------------------------------------------

  private startMic(): void {
    const media = this.deps.media === undefined
      ? (typeof navigator === 'undefined' ? undefined : navigator.mediaDevices)
      : this.deps.media;
    const make = this.audioFactory();
    if (!media?.getUserMedia || !make) {
      this.setStatus(this.micStatus, 'deviceCheck.mic.unsupported', 'error');
      return;
    }
    const gen = this.generation;
    this.setMicButton('deviceCheck.stop', true);
    this.setStatus(this.micStatus, 'deviceCheck.mic.starting', 'busy');
    let request: Promise<MediaStream>;
    try {
      request = media.getUserMedia({ audio: true });
    } catch (err) {
      this.micFailed(gen, this.micErrorKey(err));
      return;
    }
    request.then((stream) => {
      if (gen !== this.generation) {
        this.stopStream(stream);
        return;
      }
      const track = stream.getAudioTracks()[0];
      if (!track) {
        this.stopStream(stream);
        this.micFailed(gen, 'deviceCheck.mic.missing');
        return;
      }
      let ctx: AudioContext;
      let source: MediaStreamAudioSourceNode;
      let analyser: AnalyserNode;
      try {
        ctx = make();
        source = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        // Meter only: the microphone is never routed to the speakers.
        source.connect(analyser);
        void ctx.resume().catch(() => {});
      } catch {
        this.stopStream(stream);
        this.micFailed(gen, 'deviceCheck.mic.failed');
        return;
      }
      const session: MicSession = {
        stream, track, ctx, source, analyser,
        samples: new Uint8Array(analyser.fftSize), frame: 0,
        onEnded: () => this.micEnded(session),
      };
      this.mic = session;
      track.addEventListener('ended', session.onEnded);
      this.setStatus(this.micStatus, 'deviceCheck.mic.listening', '');
      if (this.micMeter) this.micMeter.hidden = false;
      this.setMeter(0);
      this.pumpMic(session, gen);
    }, (err) => {
      this.micFailed(gen, this.micErrorKey(err));
    });
  }

  private pumpMic(session: MicSession, gen: number): void {
    const request = this.deps.requestFrame ?? ((cb: () => void) => requestAnimationFrame(cb));
    session.frame = request(() => {
      if (this.mic !== session || gen !== this.generation) return;
      session.analyser.getByteTimeDomainData(session.samples);
      this.setMeter(levelPercent(session.samples));
      this.pumpMic(session, gen);
    });
  }

  private micEnded(session: MicSession): void {
    if (this.mic !== session) return;
    this.stopMic();
    this.setStatus(this.micStatus, 'deviceCheck.mic.ended', 'warn');
  }

  private micFailed(gen: number, key: string): void {
    if (gen !== this.generation) return;
    this.stopMic();
    this.setStatus(this.micStatus, key, key === 'deviceCheck.mic.ended' ? 'warn' : 'error');
  }

  private micErrorKey(err: unknown): string {
    const kind = classifyMediaError(err);
    return kind === 'other' ? 'deviceCheck.mic.failed' : `deviceCheck.mic.${kind}`;
  }

  private stopMic(): void {
    this.generation++;
    const session = this.mic;
    this.mic = undefined;
    this.setMicButton('deviceCheck.mic.test', false);
    if (this.micMeter) this.micMeter.hidden = true;
    this.setMeter(0);
    this.clearStatus(this.micStatus);
    if (!session) return;
    const cancel = this.deps.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
    cancel(session.frame);
    try {
      session.track.removeEventListener('ended', session.onEnded);
      session.source.disconnect();
      session.analyser.disconnect();
    } catch {
      /* already disconnected */
    }
    try {
      void session.ctx.close().catch(() => {});
    } catch {
      /* already closed */
    }
    this.stopStream(session.stream);
  }

  private stopStream(stream: MediaStream): void {
    try {
      for (const track of stream.getTracks()) track.stop();
    } catch {
      /* already stopped */
    }
  }

  private setMicButton(key: string, active: boolean): void {
    const button = this.micButton;
    if (!button) return;
    button.dataset.i18n = key;
    button.textContent = this.deps.t(key);
    button.setAttribute('aria-pressed', String(active));
  }

  private setMeter(percent: number): void {
    if (this.micMeter) this.micMeter.setAttribute('aria-valuenow', String(percent));
    if (this.micBar) this.micBar.style.width = `${percent}%`;
  }

  // ---- shared helpers ----------------------------------------------------

  private setStatus(el: HTMLElement | null, key: string, state: StatusState): void {
    if (!el) return;
    el.dataset.i18n = key;
    el.dataset.state = state;
    el.textContent = this.deps.t(key);
  }

  private clearStatus(el: HTMLElement | null): void {
    if (!el) return;
    delete el.dataset.i18n;
    delete el.dataset.state;
    el.textContent = '';
  }
}
