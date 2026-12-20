import { guardClock, RecordingGuard, type Reason } from './record-guard';
import { guardMessage } from './record-guard-strings';
import { lang } from './i18n';

// Owned by the meeting page. Only a host join arms the login clock; recording
// deadlines are cleared independently on manual stop, failure and breaks.
export class RecordingGuardView {
  readonly now = guardClock();
  private guard?: RecordingGuard;
  private timer?: number;
  private banner = document.querySelector<HTMLElement>('#record-guard')!;
  private label = document.querySelector<HTMLElement>('#record-guard-label')!;
  private time = document.querySelector<HTMLElement>('#record-guard-time')!;
  private extend = document.querySelector<HTMLButtonElement>('#record-extend')!;
  private record = document.querySelector<HTMLButtonElement>('#record-btn')!;
  private consent = document.querySelector<HTMLDialogElement>('#record-consent')!;
  private stop: (reason: Reason) => void;
  private recording = false;
  private generation = 0;

  constructor(stop: (reason: Reason) => void) {
    this.stop = stop;
    document.addEventListener('visibilitychange', () => this.check());
    window.addEventListener('pageshow', () => this.check());
    document.addEventListener('openroom:lang', () => this.check());
  }

  join(remainingMs: number, sentAt: number) {
    this.leave();
    this.guard = new RecordingGuard(remainingMs, sentAt);
    this.timer = window.setInterval(() => this.check(), 1000);
    this.check();
  }

  leave() {
    window.clearInterval(this.timer);
    this.guard = undefined;
    this.clear();
  }

  clear() {
    this.generation++;
    this.recording = false;
    this.guard?.clear();
    this.check();
  }

  canStart() {
    return !!this.guard?.canStart(this.now());
  }

  start(hasGuests: boolean) {
    this.recording = !!this.guard?.start(this.now(), hasGuests);
    this.check();
    return this.recording;
  }

  check(hasGuests?: boolean) {
    const now = this.now();
    const state = this.guard?.check(now, hasGuests);
    if (state?.stop) {
      this.stop(state.stop);
      return;
    }
    const blocked = !this.recording && !this.guard?.canStart(now);
    if (blocked) this.consent.close();
    if (this.guard && blocked) this.record.disabled = true;
    const message = state && guardMessage(lang(), state, blocked);
    const focused = document.activeElement === this.extend;
    this.banner.hidden = !message;
    if (this.label.textContent !== (message?.label ?? '')) this.label.textContent = message?.label ?? '';
    this.time.textContent = message?.time ?? '';
    const reason = state?.warning;
    this.extend.hidden = !message?.action;
    if (message?.action && (reason === 'duration' || reason === 'empty')) {
      if (this.extend.textContent !== message.action) this.extend.textContent = message.action;
      const generation = this.generation;
      this.extend.onclick = () => {
        if (generation !== this.generation) return;
        this.guard?.extend(this.now(), reason);
        this.check();
      };
    } else {
      this.extend.onclick = null;
      if (focused) this.record.focus({ preventScroll: true });
    }
  }
}
