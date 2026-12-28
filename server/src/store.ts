import { validDirectory, type DirectoryState } from './directoryState.js';
import { readPrivate, writePrivate } from './privateFile.js';
import path from 'node:path';
import { config } from './config.js';

/**
 * Tiny JSON-file persistence for a single-node self-hosted app. Holds the
 * owner verifier, admin preferences, rooms, meeting history and recording metadata.
 *
 * Writes are atomic (tmp file + rename) so a crash mid-write never corrupts
 * state. For a single box this is plenty; swap the backend behind the same
 * methods if you ever need multi-node shared state.
 */

export interface AdminConfig {
  configured: boolean;
  name?: string;
  passwordHash?: string;
  email: string;
  // Allowed domains for "host" accounts, e.g. ['example.com'] or ['*'].
  allowedDomains: string[];
  fromEmail: string;
  setupAt: number;
  driveFolderId: string;
  driveFolderRevision?: string;
}

export interface RoomRecord {
  seriesId?: string;
  seriesDay?: string;
  departmentId?: string;
  ownerId?: string;
  e2ee?: string; // Public key commitment only; never the room key.
  roomId: string;
  inviteCode: string;
  inviteExpiresAt?: number; // absent on legacy rooms
  inviteRevoked?: boolean;
  entry?: { paused: boolean; revision: number }; // Independent of invitation and waiting-room policy.
  waitingRoom?: boolean;
  hostEmail: string;
  name: string;
  createdAt: number;
  scheduledAt?: number; // optional — for scheduled meetings (ms epoch)
  scheduleRevision?: number; // Absent until the first schedule edit (revision zero).
  durationMinutes?: number; // Planned length only; never ends a meeting.
  description?: string; // Private notes, even on a published schedule.
  audience?: string;
  important?: boolean;
  publicSchedule?: boolean; // Only literal true opts in.
  reminder?: { enabled: boolean; leadMinutes: number }; // RP-32, opt-in per room.
  reminderSent?: string[]; // Keys already sent, capped.
}

export interface MeetingEvent {
  ts: number;
  type: 'joined' | 'left' | 'closed';
  displayName: string;
}

/** History of a meeting/class session (for stats, tracking and management). */
export interface MeetingRecord {
  ownerId?: string; // Upload identity survives closure, not a grant to read history.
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
  attendance?: { id: string; name: string; role: string; email?: string; from: number; to?: number }[];
  agenda?: { id: string; title: string; presenter: string; minutes: number }[];
  links?: { id: string; title: string; url: string }[];
  documents?: { id: string; name: string; type: string; size: number; uploadedAt: number; grants?: { id: string; to: string; tokenHash: string; expiresAt: number; createdAt: number; revokedAt?: number }[] }[];
  breaks?: { from: number; to?: number }[];
  clock?: {
    elapsed: number;
    since: number | null;
    round: number;
    pause: { at: number; until: number | null; reason?: string } | null;
    history: { start: number; end: number }[];
  };
}

export interface StoragePolicy {
  mode: 'server' | 'both' | 'drive' | 'temporary';
  days: 1 | 3 | 7 | 15 | 30;
}

export function validPolicy(value: Partial<StoragePolicy> | undefined): value is StoragePolicy {
  return !!value && ['server','both','drive','temporary'].includes(value.mode ?? '') &&
    [1,3,7,15,30].includes(value.days ?? 0);
}

export interface RecordingRecord {
  sessionId?: string;
  part?: number;
  startedAt?: number;
  durationMs?: number;
  /** Account that uploaded the part; scopes duplicate matching. */
  recorder?: string;
  /** Content hash of the stored bytes; absent on rows written before it existed. */
  sha256?: string;
  id: string;
  roomName: string;
  fileName: string;
  size: number;
  uploadedAt: number;
  export?: {
    day: string;
    sha256: string;
    destination: string;
    attempts?: number;
    nextAttempt?: number;
    state: 'pending' | 'failed' | 'unverified' | 'verified' | 'blocked';
    folderId?: string;
    allocatedId?: string;
    verifiedAt?: number;
    cleanupRevision?: string;
    cleanupAt?: number;
  };
  driveId?: string; // Google Drive file id, if exported
}

interface StateShape {
  directory?: DirectoryState;
  storage?: { policy: StoragePolicy; revision: string };
  downloads: { ts: number; email: string; recordingId: string }[];
  retentionDays: number;
  admin: AdminConfig;
  rooms: Record<string, RoomRecord>; // keyed by inviteCode
  meetings: Record<string, MeetingRecord>; // keyed by roomId
  recordings: Record<string, RecordingRecord>; // keyed by recording id
  templates?: Record<string, RoomTemplate>; // RP-30 saved room settings, keyed by template id
}

// Only ordinary room settings: never a guest, a secret, an invite code, a
// public flag or a recording.
export interface RoomTemplate {
  id: string;
  name: string;
  waitingRoom: boolean;
  durationMinutes: number;
  audience?: string;
  description?: string;
  important?: boolean;
  createdAt: number;
}

const DEFAULT_STATE: StateShape = {
  downloads: [],
  retentionDays: 0,
  admin: {
    configured: false,
    email: '',
    allowedDomains: [],
    fromEmail: 'OpenRoom <onboarding@resend.dev>',
    setupAt: 0,
    driveFolderId: '',
  },
  rooms: {},
  meetings: {},
  recordings: {},
};

// Project on both read and write: never spread a legacy admin object into a snapshot.
function snapshot(raw: Partial<StateShape>): StateShape {
  const admin = raw.admin;
  const record = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!admin || typeof admin.configured !== 'boolean' || typeof admin.email !== 'string' ||
      (admin.configured && !admin.email) || !Array.isArray(admin.allowedDomains) ||
      !admin.allowedDomains.every(d => typeof d === 'string') ||
      (admin.name !== undefined && typeof admin.name !== 'string') ||
      (admin.passwordHash !== undefined && (!admin.configured || typeof admin.passwordHash !== 'string' ||
        !/^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{64}$/.test(admin.passwordHash))) ||
      (admin.fromEmail !== undefined && typeof admin.fromEmail !== 'string') ||
      (admin.driveFolderId !== undefined && typeof admin.driveFolderId !== 'string') ||
      (admin.setupAt !== undefined && !Number.isFinite(admin.setupAt)) ||
      (raw.directory !== undefined && (!admin.configured || !validDirectory(raw.directory, admin.email))) ||
      (raw.storage !== undefined && (!validPolicy(raw.storage?.policy) ||
        typeof raw.storage.revision !== 'string' || !raw.storage.revision)) ||
      (raw.retentionDays !== undefined && (!Number.isInteger(raw.retentionDays) || raw.retentionDays < 0 || raw.retentionDays > 3650)) ||
      (raw.downloads !== undefined && (!Array.isArray(raw.downloads) || raw.downloads.some(d =>
        !record(d) || !Number.isSafeInteger(d.ts) || typeof d.email !== 'string' || typeof d.recordingId !== 'string'))) ||
      [raw.rooms, raw.meetings, raw.recordings, raw.templates].some(v => v !== undefined && !record(v))) {
    throw new Error('Invalid openroom.json structure; restore a protected backup');
  }
  return {
    admin: {
      configured: admin.configured, email: admin.email, allowedDomains: admin.allowedDomains,
      ...(admin.name === undefined ? {} : { name: admin.name }),
      ...(admin.passwordHash === undefined ? {} : { passwordHash: admin.passwordHash }),
      fromEmail: admin.fromEmail ?? config.fromEmail, setupAt: admin.setupAt ?? 0,
      driveFolderId: admin.driveFolderId ?? '',
      ...(typeof admin.driveFolderRevision === 'string' && {driveFolderRevision:admin.driveFolderRevision}),
    },
    ...(raw.directory && {directory: raw.directory}),
    ...(raw.storage && {storage: raw.storage}),
    downloads: raw.downloads ?? [], retentionDays: raw.retentionDays ?? 0,
    rooms: raw.rooms ?? {}, meetings: raw.meetings ?? {}, recordings: raw.recordings ?? {},
    ...(raw.templates && Object.keys(raw.templates).length ? { templates: raw.templates } : {}),
  };
}

class Store {
  private state: StateShape;
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
    const bytes = readPrivate(file);
    if (!bytes) {
      this.state = structuredClone(DEFAULT_STATE);
      return;
    }
    let raw: Partial<StateShape>;
    try {
      raw = JSON.parse(bytes.toString('utf8'));
    } catch {
      // Node's JSON syntax errors may include part of a credential.
      throw new Error('Invalid openroom.json; restore a protected backup');
    }
    this.state = snapshot(raw);
    if (JSON.stringify(this.state) !== JSON.stringify(raw)) {
      this.save(); // Complete migration before serving any request. Never copy old secrets.
      console.warn('Updated openroom.json. Check server mail settings and reconnect Drive if needed.');
    }
  }

  private pending?: NodeJS.Timeout;

  // Only attendance is batched. Config and break transitions commit before acknowledgement.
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
    writePrivate(this.file, JSON.stringify(snapshot(this.state)));
  }

  commitAdmin(admin: AdminConfig): void {
    const previous = this.state.admin;
    this.state.admin = admin;
    try {
      this.save();
    } catch (error) {
      this.state.admin = previous;
      throw error;
    }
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
}

// Singleton. DATA_DIR (default ./data) resolves relative to the process CWD;
// mount it as a volume in Docker so state survives restarts.
export const store = new Store(path.join(config.dataDir, 'openroom.json'));