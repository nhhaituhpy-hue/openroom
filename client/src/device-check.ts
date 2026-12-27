// Optional pre-join device check. Everything here stays in this tab: it never
// joins a room, publishes media or changes the devices the meeting uses later.

export interface DeviceCheckDeps {
  /** Translate an i18n key (see client/src/i18n.ts). */
  t: (key: string) => string;
  /** AudioContext factory; null disables the speaker test. */
  createAudioContext?: (() => AudioContext) | null;
  /** Milliseconds before the test sound is treated as finished. */
  toneFallbackMs?: number;
}

type StatusState = '' | 'busy' | 'ok' | 'warn' | 'error';

const TONE_FALLBACK_MS = 900;

interface Tone {
  ctx: AudioContext;
  osc: OscillatorNode;
  gain: GainNode;
  timer?: ReturnType<typeof setTimeout>;
  ended: boolean;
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
  private readonly doc: Document;
  private readonly deps: DeviceCheckDeps;
  private generation = 0;
  private tone?: Tone;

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

    this.openButton?.addEventListener('click', () => this.open());
    for (const button of this.closeButtons) button.addEventListener('click', () => this.close());
    // Esc closes a modal dialog natively; clean up whichever way it closes.
    this.dialog?.addEventListener('close', () => this.stopAll());
    this.speakerButton?.addEventListener('click', () => this.playTone());
    this.speakerYes?.addEventListener('click', () => this.answer(true));
    this.speakerNo?.addEventListener('click', () => this.answer(false));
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
  }

  // ---- speaker -----------------------------------------------------------

  private playTone(): void {
    this.stopTone();
    this.hideAsk();
    // Undefined means the browser default; null disables the speaker test.
    const make = this.deps.createAudioContext === undefined
      ? (() => new AudioContext())
      : this.deps.createAudioContext;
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
