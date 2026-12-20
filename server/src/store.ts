import { readPrivate, writePrivate } from './privateFile.js';
import path from 'node:path';
import { config } from './config.js';

/**
 * Tiny JSON-file persistence for a single-node self-hosted app. Holds the
 * non-secret admin preferences, rooms, meeting history and recording metadata.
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
  fromEmail: string;
  setupAt: number;
  driveFolderId: string;
}

export interface RoomRecord {
  e2ee?: string; // Public key commitment only; never the room key.
  roomId: string;
  inviteCode: string;
  inviteExpiresAt?: number; // absent on legacy rooms
  inviteRevoked?: boolean;
  waitingRoom?: boolean;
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
  admin: AdminConfig;
  rooms: Record<string, RoomRecord>; // keyed by inviteCode
  meetings: Record<string, MeetingRecord>; // keyed by roomId
  recordings: Record<string, RecordingRecord>; // keyed by recording id
}

const DEFAULT_STATE: StateShape = {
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
      (admin.fromEmail !== undefined && typeof admin.fromEmail !== 'string') ||
      (admin.driveFolderId !== undefined && typeof admin.driveFolderId !== 'string') ||
      (admin.setupAt !== undefined && !Number.isFinite(admin.setupAt)) ||
      [raw.rooms, raw.meetings, raw.recordings].some(v => v !== undefined && !record(v))) {
    throw new Error('Invalid openroom.json structure; restore a protected backup');
  }
  return {
    admin: {
      configured: admin.configured, email: admin.email, allowedDomains: admin.allowedDomains,
      fromEmail: admin.fromEmail ?? config.fromEmail, setupAt: admin.setupAt ?? 0,
      driveFolderId: admin.driveFolderId ?? '',
    },
    rooms: raw.rooms ?? {}, meetings: raw.meetings ?? {}, recordings: raw.recordings ?? {},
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
}

// Singleton. DATA_DIR (default ./data) resolves relative to the process CWD;
// mount it as a volume in Docker so state survives restarts.
export const store = new Store(path.join(config.dataDir, 'openroom.json'));