/** A tile can be subscribed and unsubscribed many times during one publication. */
export class CameraPower {
  private published?: boolean;
  private live?: boolean;
  private publicationAt = -Infinity;
  private deliveryAt = -Infinity;

  update(published: boolean, live: boolean, now = performance.now()): 'on' | 'off' | undefined {
    if (this.published === published && this.live === live) return;
    if (this.published !== undefined && this.published !== published) this.publicationAt = now;
    if (this.live !== undefined && this.live !== live) this.deliveryAt = now;
    this.published = published;
    this.live = live;
    // Either edge may come first. Never wait on media or pair an old edge with a later speaker change.
    if (published !== live) return;
    const paired = now - Math.min(this.publicationAt, this.deliveryAt) < 1500;
    this.publicationAt = this.deliveryAt = -Infinity;
    if (paired) return live ? 'on' : 'off';
  }
}

type Cue = 'on' | 'off' | 'pause' | 'resume' | 'loss';

export class StageMotion {
  private cameras = new WeakMap<HTMLElement, CameraPower>();
  private active = new Map<HTMLElement, () => void>();

  private readonly preference?: MediaQueryList;

  constructor(preference = globalThis.matchMedia?.('(prefers-reduced-motion: no-preference)')) {
    this.preference = preference;
  }

  camera(tile: HTMLElement, kind: 'self' | 'peer' | 'screen', published: boolean, track: MediaStreamTrack | null) {
    const live = track?.readyState === 'live';
    if (kind === 'screen' || tile.hidden) return this.drop(tile);
    const animate = this.preference?.matches && !tile.ownerDocument.hidden;
    let power = this.cameras.get(tile);
    if (!power) this.cameras.set(tile, power = new CameraPower());
    // Record a quiet baseline, but do not arm a later reveal while motion is disabled.
    const cue = power.update(kind === 'self' ? live : published, live, animate ? undefined : -Infinity);
    if (cue) this.play(tile, cue, live ? track : null);
    else if (kind === 'peer' && published !== live) this.active.get(tile)?.();
  }

  breakChange(grid: HTMLElement, rest: HTMLElement, wasPaused: boolean, paused: boolean) {
    if (wasPaused === paused) return;
    this.drop(paused ? grid : rest);
    this.play(paused ? rest : grid, paused ? 'pause' : 'resume');
  }

  loss(surface: HTMLElement, retries: number) {
    if (!retries) this.play(surface, 'loss');
  }

  drop(target: HTMLElement) {
    this.cameras.delete(target);
    this.active.get(target)?.();
  }

  private play(target: HTMLElement, cue: Cue, track: MediaStreamTrack | null = null) {
    this.active.get(target)?.();
    if (!this.preference?.matches || target.hidden || target.ownerDocument.hidden) return;
    const layer = target.ownerDocument.createElement('span');
    layer.className = 'stage-motion';
    layer.dataset.cue = cue;
    layer.setAttribute('aria-hidden', 'true');
    if (cue !== 'loss') layer.append(target.ownerDocument.createElement('span'));
    const finish = () => {
      if (this.active.get(target) !== finish) return;
      clearTimeout(timer);
      track?.removeEventListener('ended', finish);
      this.preference?.removeEventListener('change', finish);
      this.active.delete(target);
      layer.remove();
    };
    this.active.set(target, finish);
    const timer = setTimeout(finish, 1200); // also retire detached or CSS-disabled layers
    this.preference.addEventListener('change', finish);
    track?.addEventListener('ended', finish);
    const done = (event: AnimationEvent) => {
      if (event.target === layer && !event.pseudoElement) finish();
    };
    layer.addEventListener('animationend', done);
    layer.addEventListener('animationcancel', done);
    target.append(layer);
  }
}
