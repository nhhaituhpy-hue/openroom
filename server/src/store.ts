import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/**
 * Tiny JSON-file persistence for a single-node self-hosted app. Holds the
 * admin configuration, sessions, OTP codes and room/invite records.
 *
 * Writes are atomic (tmp file + rename) so a crash mid-write never corrupts
 * state. For a single box this is plenty; swap the backend behind the same
 * methods if you ever need multi-node shared state.
 */

export interface AdminConfig {
  configured: boolean;
  email: string;
  // Allowed domains for "host" accounts, e.g. ['cnsvn.com'] or ['*'].
  allowedDomains: string[];
  resendApiKey: string;
  fromEmail: string;
  setupAt: number;
  // Optional Google Drive export (service-account JSON + target folder id).
  driveServiceAccount: string;
  driveFolderId: string;
  // OAuth (recommended) — user connects their own Drive via Google login.
  driveClientId: string;
  driveClientSecret: string;
  driveRefreshToken: string;
}

export interface Session {
  email: string;
  role: 'admin' | 'host';
  expiresAt: number;
}

export interface OtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

export interface RoomRecord {
  e2ee?: string; // Public key commitment only; never the room key.
  roomId: string;
  inviteCode: string;
  hostEmail: string;
  name: string;
  createdAt: number;
  scheduledAt?: number; // optional — for scheduled meetings (ms epoch)
  description?: string;
}

export interface MeetingEvent {
  ts: number;
  type: 'joined' | 'left' | 'closed';
  displayName: string;
}

/** History of a meeting/class session (for stats, tracking and management). */
export interface MeetingRecord {
  historyCleared?: boolean;
  elapsedBaseline?: number;
  roomId: string;
  inviteCode: string;
  roomName: string;
  hostEmail: string;
  createdAt: number;
  closedAt: number | null;
  peakPeers: number;
  joins: number;
  uniqueNames: string[];
  events: MeetingEvent[];
  clock?: {
    elapsed: number;
    since: number | null;
    round: number;
    pause: { at: number; until: number | null } | null;
    history: { start: number; end: number }[];
  };
}

export interface RecordingRecord {
  id: string;
  roomName: string;
  fileName: string;
  size: number;
  uploadedAt: number;
  driveId?: string; // Google Drive file id, if exported
}

interface StateShape {
  downloads: { ts: number; email: string; recordingId: string }[];
  retentionDays: number;
  admin: AdminConfig;
  sessions: Record<string, Session>;
  otp: Record<string, OtpRecord>;
  rooms: Record<string, RoomRecord>; // keyed by inviteCode
  meetings: Record<string, MeetingRecord>; // keyed by roomId
  recordings: Record<string, RecordingRecord>; // keyed by recording id
}

const DEFAULT_STATE: StateShape = {
  downloads: [],
  retentionDays: 0,
  admin: {
    configured: false,
    email: '',
    allowedDomains: [],
    resendApiKey: '',
    fromEmail: 'OpenRoom <onboarding@resend.dev>',
    setupAt: 0,
    driveServiceAccount: '',
    driveFolderId: '',
    driveClientId: '',
    driveClientSecret: '',
    driveRefreshToken: '',
  },
  sessions: {},
  otp: {},
  rooms: {},
  meetings: {},
  recordings: {},
};

class Store {
  private state: StateShape;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    this.state = this.load();
  }

  private load(): StateShape {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StateShape>;
      return {
        admin: { ...DEFAULT_STATE.admin, ...(raw.admin ?? {}) },
        downloads: raw.downloads ?? [],
        retentionDays: raw.retentionDays ?? 0,
        sessions: raw.sessions ?? {},
        otp: raw.otp ?? {},
        rooms: raw.rooms ?? {},
        meetings: raw.meetings ?? {},
        recordings: raw.recordings ?? {},
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return structuredClone(DEFAULT_STATE);
    }
  }

  private pending?: NodeJS.Timeout;

  // Only attendance is batched. Auth and break transitions commit before acknowledgement.
  schedule(): void {
    if (this.pending) return;
    this.pending = setTimeout(() => {
      this.pending = undefined;
      try { this.save(); } catch (e) { console.error('Attendance save failed', e); }
    }, 1000);
    this.pending.unref();
  }

  save(): void {
    clearTimeout(this.pending);
    this.pending = undefined;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600, flush: true });
    fs.renameSync(tmp, this.file);
  }

  get data(): StateShape {
    return this.state;
  }

  // Keep a minimal operational row for reusable invites: signaling and
  // break recovery require a clock even when there is no reportable history.
  retain(days = this.state.retentionDays, purge = false): void {
    const previous = this.state;
    const next = { ...previous, retentionDays: days };
    let changed = days !== previous.retentionDays;
    if (purge || days > 0) {
      const cutoff = purge ? Infinity : Date.now() - days * 86_400_000;
      next.downloads = previous.downloads.filter(d => d.ts > cutoff);
      changed ||= next.downloads.length !== previous.downloads.length;
      next.meetings = { ...previous.meetings };
      for (const [id, m] of Object.entries(previous.meetings)) {
        const c = m.clock;
        const last = m.closedAt ?? Math.max(m.createdAt, m.events.at(-1)?.ts ?? 0,
          c?.pause?.at ?? 0, c?.history.at(-1)?.end ?? 0);
        if (m.closedAt != null && last <= cutoff) {
          delete next.meetings[id];
          changed = true;
          continue;
        }
        const inProgress = c?.since != null || !!c?.pause;
        const expired = last <= cutoff && c?.since == null;
        if (purge || (expired && (!m.historyCleared || (c && !inProgress)))) {
          // A reused report starts at its first join. Only the room's creation time may survive.
          const room = previous.rooms[m.inviteCode];
          next.meetings[id] = { ...m, historyCleared: true, joins: 0, peakPeers: 0,
            createdAt: room?.roomId === id ? room.createdAt : 0,
            events: [], uniqueNames: [], elapsedBaseline: undefined,
            clock: c && inProgress ? { ...c, history: [] } : undefined };
          changed = true;
          continue;
        }
        const events = m.events.filter(e => e.ts > cutoff);
        const history = c?.history.filter(h => h.end > cutoff);
        const uniqueNames = [...new Set(events.filter(e => e.type === 'joined').map(e => e.displayName))];
        if (events.length !== m.events.length || history?.length !== c?.history.length ||
            uniqueNames.length !== m.uniqueNames.length || uniqueNames.some((name, i) => name !== m.uniqueNames[i])) {
          next.meetings[id] = { ...m, events, uniqueNames,
            clock: c && history ? { ...c, history } : undefined };
          changed = true;
        }
      }
    }
    if (!changed) return;
    this.state = next;
    try { this.save(); }
    catch (err) { this.state = previous; throw err; }
  }

  /** Drop expired sessions and OTP records. Call opportunistically. */
  prune(): void {
    this.retain();
    const now = Date.now();
    let dirty = false;
    for (const [k, s] of Object.entries(this.state.sessions)) {
      if (now > s.expiresAt) {
        delete this.state.sessions[k];
        dirty = true;
      }
    }
    for (const [k, o] of Object.entries(this.state.otp)) {
      if (now > o.expiresAt) {
        delete this.state.otp[k];
        dirty = true;
      }
    }
    if (dirty) this.save();
  }
}

// Singleton. DATA_DIR (default ./data) resolves relative to the process CWD;
// mount it as a volume in Docker so state survives restarts.
export const store = new Store(path.join(config.dataDir, 'openroom.json'));