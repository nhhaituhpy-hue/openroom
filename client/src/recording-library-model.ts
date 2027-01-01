export const statuses = ['server', 'pending', 'failed', 'verified', 'unverified', 'blocked'] as const;
export type Recording = {
  id: string; fileName: string; roomName: string; size: number; uploadedAt: number;
  driveId?: string; driveFolderId?: string; sessionId?: string; part?: number;
  startedAt?: number; durationMs?: number; local?: boolean; sync?: typeof statuses[number];
  retryable?: boolean; cleanupAt?: number; verifiedAt?: number;
};
// Reject malformed refreshes as a whole: they must not turn into an empty list or enable deletes.
export function validLibrary(rows: unknown): rows is Recording[] {
  const ids = new Set<string>();
  return Array.isArray(rows) && rows.every((r: Recording) => {
    if (!r || typeof r.id !== 'string' || !r.id || r.id === '.' || r.id === '..' || ids.has(r.id)) return false;
    ids.add(r.id);
    return typeof r.roomName === 'string' && typeof r.fileName === 'string' &&
      Number.isSafeInteger(r.size) && r.size >= 0 && Number.isFinite(r.uploadedAt) &&
      (r.sessionId == null || typeof r.sessionId === 'string') &&
      (r.part == null || Number.isSafeInteger(r.part)) &&
      (r.local === undefined || typeof r.local === 'boolean') &&
      (r.sync === undefined || statuses.includes(r.sync)) &&
      (r.retryable === undefined || typeof r.retryable === 'boolean') &&
      [r.startedAt, r.cleanupAt, r.verifiedAt, r.durationMs].every(n => n == null || Number.isFinite(n));
  });
}

export type Group = { key: string; parts: Recording[] };
export const start = (r: Recording) => r.startedAt ?? r.uploadedAt;

export function groupRecordings(rows: Recording[]): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const key = row.sessionId?.trim() ? `session:${row.sessionId}` : `legacy:${row.id}`;
    if (!groups.has(key)) groups.set(key, { key, parts: [] });
    groups.get(key)!.parts.push(row);
  }
  for (const { parts } of groups.values()) {
    // Use a single ordering per run, even if some part numbers are missing.
    const numbered = parts.every(r => Number.isInteger(r.part));
    parts.sort((a, b) => (numbered ? a.part! - b.part! : 0) || start(a) - start(b) || a.id.localeCompare(b.id));
  }
  return [...groups.values()].sort((a, b) => start(b.parts[0]) - start(a.parts[0]));
}

// Old records predate local cleanup. An exported file isn't verified merely because it has an ID.
// Only gaps between numbered parts of one session are reported. The last
// part is never guessed, and rows without part numbers are left alone.
export function missingParts(parts: Recording[]): number[] {
  if (!parts.length || !parts.every((r) => Number.isInteger(r.part))) return [];
  const seen = new Set(parts.map((r) => r.part!));
  const low = Math.min(...seen), high = Math.max(...seen);
  const out: number[] = [];
  for (let n = low + 1; n < high; n++) if (!seen.has(n)) out.push(n);
  return out;
}

export const local = (r: Recording) => r.local !== false;
export const status = (r: Recording) => r.sync ?? (r.driveId ? 'unverified' : 'server');
export const validDriveId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,256}$/.test(value) && value !== 'root';

export function storage(rows: Recording[]) {
  let server = 0, saved = 0;
  for (const row of rows) {
    if (local(row)) server += row.size;
    else if (validDriveId(row.driveId)) saved += row.size;
  }
  return { server, saved };
}

type Filters = { search?: string; day?: string; status?: string };
export function libraryPage(groups: Group[], filter: Filters, requested: number) {
  const query = filter.search?.trim().toLowerCase();
  const day = filter.day && new Date(`${filter.day}T00:00:00`).toDateString();
  const matches = groups.filter(g => g.parts.some(r =>
    (!query || `${r.roomName} ${r.fileName}`.toLowerCase().includes(query)) &&
    (!day || new Date(start(r)).toDateString() === day) && (!filter.status || status(r) === filter.status)));
  const size = 10, pages = Math.max(1, Math.ceil(matches.length / size));
  const page = Math.min(pages, Math.max(1, requested));
  return { groups: matches.slice((page - 1) * size, page * size), count: matches.length, page, pages };
}

export type Removal = 'local' | 'entry' | 'permanent';
export function removal(r: Recording): Removal | undefined {
  if (r.local === false) return 'entry';
  if (r.local !== true) return;
  if (validDriveId(r.driveId)) return 'local';
  if (!r.driveId && (r.sync === 'server' || r.sync === 'failed' || r.sync === 'blocked')) return 'permanent';
}

function path(r: Recording) {
  if (!r.id || r.id === '.' || r.id === '..') throw new Error('Invalid recording');
  return `/api/recordings/${encodeURIComponent(r.id)}`;
}

export async function changeRecording(r: Recording, action: Removal | 'retry',
  api: (path: string, options: { method: string }) => Promise<{ ok?: boolean; error?: string }>) {
  const retry = action === 'retry';
  if (retry ? r.retryable !== true : removal(r) !== action) throw new Error('Unavailable action');
  const route = path(r) + (action === 'permanent' ? '' : `/${action}`);
  const result = await api(route, { method: retry ? 'POST' : 'DELETE' });
  if (result?.error === 'unauthorized') throw new DOMException('Sign in required', 'NotAllowedError');
  if (result?.ok !== true) throw new Error('Unconfirmed action');
}

export async function readPart(r: Recording, drive: boolean, signal: AbortSignal): Promise<Blob> {
  if (drive ? !validDriveId(r.driveId) : !local(r)) throw new Error('Unavailable source');
  const response = await fetch(path(r) + (drive ? '/drive' : ''), {
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
  });
  if (response.status === 401) throw new DOMException('Sign in required', 'NotAllowedError');
  if (!response.ok) throw new Error('Unavailable recording');
  const blob = await response.blob();
  if (!blob.size || blob.size !== r.size || /^(?:text\/|application\/json)/i.test(blob.type)) {
    throw new Error('Invalid recording');
  }
  return blob;
}

export type Playback = {
  group: Group; index: number;
  phase: 'loading' | 'ready' | 'manual' | 'failed' | 'ended' | 'gap';
};

export function createPlayer(video: HTMLVideoElement, render: (state?: Playback) => void, read = readPart) {
  let state: Playback | undefined;
  let active: AbortController | undefined;
  let url = '';

  function release() {
    active?.abort();
    active = undefined;
    video.onended = video.onerror = video.onplaying = null;
    if (url) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      url = '';
    }
  }
  function stop() {
    release();
    state = undefined;
    render();
  }
  function move(delta: number) {
    if (state) return play(state.group, state.index + delta);
  }
  async function play(group: Group, index: number) {
    const part = group.parts[index];
    if (!part) return;
    release();
    const request = active = new AbortController();
    const current: Playback = state = { group, index, phase: 'loading' };
    render(current);
    function update(phase: Playback['phase']) {
      if (active !== request) return;
      if (phase === 'failed') release();
      current.phase = phase;
      render(current);
    }
    try {
      const blob = await read(part, !local(part), request.signal);
      if (active !== request) return;
      url = URL.createObjectURL(blob);
      video.onerror = () => update('failed');
      video.onplaying = () => update('ready');
      video.onended = () => {
        if (active !== request) return;
        const next = current.group.parts[current.index + 1];
        if (!next) return update('ended');
        if (part.part != null && next.part != null && next.part !== part.part + 1) return update('gap');
        return move(1);
      };
      video.src = url;
      await video.play();
    } catch (error) {
      update(error instanceof DOMException && error.name === 'NotAllowedError' && url ? 'manual' : 'failed');
    }
  }
  function refresh(groups: Group[]) {
    if (!state) return true;
    const previous = state.group.parts[state.index];
    const group = groups.find(g => g.key === state!.group.key);
    const index = group?.parts.findIndex(r => r.id === previous.id) ?? -1;
    const next = group?.parts[index];
    if (!group || !next || next.size !== previous.size || next.uploadedAt !== previous.uploadedAt ||
        local(next) !== local(previous) || (!local(next) && next.driveId !== previous.driveId)) {
      stop();
      return false;
    }
    state.group = group;
    state.index = index;
    render(state);
    return true;
  }
  return { play, move, stop, refresh };
}
