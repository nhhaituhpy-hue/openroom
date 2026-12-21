import { verificationMode } from './verifyGuest.js';

export type Shield = { active: boolean; revision: number; allowed: boolean; required: boolean; unavailable?: boolean };

// Live-room override only: it cannot weaken global policy or outlive the room.
export class RoomShield {
  private forced = false;
  private revision = 0;
  private alertAt = 0;
  private pending = 0;
  private timer?: NodeJS.Timeout;
  constructor(private send: (event: string, data: unknown) => void) {}

  state(): Shield {
    const mode = verificationMode();
    if (mode === undefined) {
      return { active: false, revision: this.revision, allowed: false, required: false, unavailable: true };
    }
    return { active: mode === 'always' || (mode === 'auto' && this.forced),
      revision: this.revision, allowed: mode === 'auto', required: mode === 'always' };
  }

  configure() {
    const mode = verificationMode();
    if (mode !== undefined && mode !== 'auto') this.forced = false;
    this.revision++;
    this.send('protection:state', this.state());
  }

  change(active: boolean, revision: number) {
    if (!this.state().allowed || revision !== this.revision) return false;
    if (this.forced !== active) {
      this.forced = active;
      this.configure();
    }
    return true;
  }

  flag() {
    this.pending++;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.alertAt = Date.now();
      const count = this.pending;
      this.pending = 0;
      this.send('protection:alert', { count });
    }, Math.max(1200, this.alertAt + 30_000 - Date.now()));
    this.timer.unref();
  }

  silence() {
    clearTimeout(this.timer);
    this.pending = 0;
    this.timer = undefined;
  }
}
