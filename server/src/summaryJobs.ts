import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readPrivate, writePrivate } from './privateFile.js';
import type { RecordingRecord } from './store.js';

const kind = z.enum(['meeting', 'lesson']);
const language = z.enum(['vi', 'en']);
const failure = z.enum(['audio', 'silence', 'source', 'credentials', 'quota', 'provider',
  'interrupted', 'duration', 'stale', 'storage', 'timeout', 'local-asr', 'local-llm']);
const summary = z.strictObject({ text: z.string().trim().min(1).max(64_000), createdAt: z.int().positive(), kind, language });
const snapshot = z.strictObject({
  status: z.enum(['none', 'running', 'complete', 'failed', 'cancelled']), revision: z.uuid(),
  total: z.int().positive(), completed: z.int().nonnegative(), error: failure.optional(), summary: summary.optional(),
});
const stored = z.strictObject({ name: z.string(), state: snapshot });
type State = z.infer<typeof snapshot>;
type Kind = z.infer<typeof kind>;
type Language = z.infer<typeof language>;
interface Dependencies {
  records: () => RecordingRecord[];
  directory: string;
  settings: () => { enabled: boolean; revision: string; maxMinutes: number };
  process: (parts: RecordingRecord[], kind: Kind, language: Language, signal: AbortSignal,
    progress: (completed: number) => void, guard: (scope?: 'drive') => void) => Promise<string>;
}

const maxParts = 480;
const revisionBody = z.strictObject({ revision: z.string().min(1).max(256) });
const startBody = revisionBody.extend({ settingsRevision: z.string().min(1).max(256),
  partIds: z.array(z.string().min(1).max(256)).min(1).max(maxParts), consent: z.literal(true), kind, language });
const validId = (id: string) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
const groupKey = (r: RecordingRecord) => r.sessionId?.trim() ? `session:${r.sessionId}` : `legacy:${r.id}`;

function index(rows: RecordingRecord[]) {
  const groups = new Map<string, RecordingRecord[]>();
  const ids = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    const key = groupKey(row);
    if (ids.has(row.id)) duplicates.add(row.id);
    ids.set(row.id, key);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return { groups, ids, duplicates };
}

function group(parts: RecordingRecord[], duplicates: Set<string>) {
  if (parts.length > maxParts) throw new Error('duration');
  parts.sort((a, b) => (a.part ?? 0) - (b.part ?? 0));
  const numbered = !!parts[0].sessionId?.trim();
  if (parts.some((r, i) => !validId(r.id) || duplicates.has(r.id) ||
      ((numbered || r.part != null) && r.part !== i + 1))) throw new Error('incomplete');
  // A verified Drive export/release changes where bytes live, not which recording they represent.
  const identity = parts.map(r => [r.id, r.sessionId, r.part, r.uploadedAt, r.size, r.startedAt, r.durationMs]);
  const fingerprint = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  return { parts, fingerprint };
}

// Single writer: do not grant a second slot while an aborted processor is still unwinding.
let active: { file: string; revision: string; controller: AbortController; guard: () => void } | undefined;

function storage<T>(operation: () => T): T {
  try { return operation(); } catch { throw new Error('storage'); }
}

export function createSummaryJobs(deps: Dependencies) {
  const emptyRevisions = new Map<string, string>();
  function lookup(id: string) {
    const { ids, groups, duplicates } = storage(() => index(deps.records()));
    const key = validId(id) && ids.get(id);
    if (!key) throw new Error('unavailable');
    const result = group(groups.get(key)!, duplicates);
    if (result.parts[0].id !== id) throw new Error('unavailable');
    return result;
  }
  const directory = path.resolve(deps.directory);
  const fileFor = (fingerprint: string) => path.join(directory, `${fingerprint}.summary.json`);
  function ensurePrivate() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory()) throw new Error('storage');
    if ((stat.mode & 0o7777) !== 0o700) fs.chmodSync(directory, 0o700);
  }
  function save(file: string, state: State) {
    storage(() => {
      ensurePrivate();
      writePrivate(file, JSON.stringify({ name: path.basename(file), state }));
    });
    return state;
  }
  function read({ parts, fingerprint }: ReturnType<typeof group>, recover = true): State {
    return storage(() => {
      ensurePrivate();
      const file = fileFor(fingerprint);
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (stat && stat.size > 512_000) throw new Error('storage');
      const bytes = readPrivate(file);
      if (!bytes) {
        const revision = emptyRevisions.get(fingerprint) ?? randomUUID();
        emptyRevisions.set(fingerprint, revision);
        return { status: 'none', revision, total: parts.length, completed: 0 };
      }
      const { name, state } = stored.parse(JSON.parse(bytes.toString('utf8')));
      if (name !== path.basename(file)) throw new Error('storage');
      if (state.total !== parts.length || state.completed > state.total) throw new Error('storage');
      // A checkpoint without its live owner is never queued for another paid attempt.
      if (recover && state.status === 'running' && (active?.file !== file || active.revision !== state.revision)) {
        return save(file, { ...state, status: 'failed', error: 'interrupted', revision: randomUUID() });
      }
      return state;
    });
  }
  function get(id: string) { return read(lookup(id)); }

  function start(id: string, body: unknown, authorized: (scope?: 'drive') => boolean): State {
    const run = lookup(id);
    const previous = read(run);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid');
    if (!Object.hasOwn(body, 'consent') || (body as { consent?: unknown }).consent !== true) throw new Error('consent');
    const ids = (body as { partIds?: unknown }).partIds;
    if (!Array.isArray(ids) || ids.length > maxParts) throw new Error('invalid');
    const request = startBody.safeParse(body);
    if (!request.success) throw new Error('invalid');
    const input = request.data;
    const settings = storage(deps.settings);
    const { maxMinutes } = settings;
    if (!settings.enabled) throw new Error('disabled');
    if (input.revision !== previous.revision || input.settingsRevision !== settings.revision || !storage(authorized) ||
        input.partIds.length !== run.parts.length || run.parts.some((r, i) => r.id !== input.partIds[i])) {
      throw new Error('stale');
    }
    // Browser metadata can reject work early, never authorize more audio than the processor's hard limit.
    const known = run.parts.reduce((sum, r) => sum + (r.durationMs ?? 0), 0);
    if (!Number.isFinite(settings.maxMinutes) || settings.maxMinutes <= 0 ||
        run.parts.some(r => r.durationMs != null && (!Number.isSafeInteger(r.durationMs) || r.durationMs < 0)) ||
        known > settings.maxMinutes * 60_000) throw new Error('duration');
    if (active) throw new Error('busy');
    const file = fileFor(run.fingerprint);
    const job = { file, revision: randomUUID(), controller: new AbortController(), guard };
    const state = save(file, { status: 'running', revision: job.revision, total: run.parts.length,
      completed: 0, ...(previous.summary && { summary: previous.summary }) });
    emptyRevisions.delete(run.fingerprint);
    active = job;
    function stop(error: 'stale' | 'storage'): never {
      if (job.controller.signal.aborted) throw new Error('stale');
      try { save(file, { ...state, status: 'failed', revision: randomUUID(), error }); }
      finally { job.controller.abort(); }
      throw new Error(error);
    }
    function guard(scope?: 'drive') {
      if (active !== job || job.controller.signal.aborted) throw new Error('stale');
      // Do not recreate an erased checkpoint or replace a different writer's state.
      try {
        const checkpoint = read(run, false);
        if (checkpoint.status !== 'running' || checkpoint.revision !== job.revision) throw new Error('stale');
      } catch (error) {
        job.controller.abort();
        throw error;
      }
      let current;
      try { current = lookup(id); } catch (error) {
        if (error instanceof Error && error.message === 'storage') stop('storage');
      }
      if (current?.fingerprint !== run.fingerprint) {
        job.controller.abort();
        storage(() => {
          ensurePrivate();
          fs.rmSync(file, { force: true });
        });
        throw new Error('stale');
      }
      let valid;
      try {
        const config = deps.settings();
        valid = authorized(scope) && config.enabled && config.revision === input.settingsRevision && config.maxMinutes === maxMinutes;
      } catch { stop('storage'); }
      if (!valid) stop('stale');
      if (job.controller.signal.aborted) throw new Error('stale');
    }
    function progress(completed: number) {
      guard();
      if (Number.isInteger(completed) && completed > state.completed && completed <= state.total) {
        state.completed = completed;
        save(file, state);
      }
    }
    async function execute() {
      try {
        guard();
        const text = await deps.process(run.parts, input.kind, input.language, job.controller.signal, progress, guard);
        guard();
        const result = summary.parse({ text, createdAt: Date.now(), kind: input.kind, language: input.language });
        save(file, { status: 'complete', revision: randomUUID(), total: state.total, completed: state.total, summary: result });
      } catch (error) {
        // A failed guard already terminated or purged the checkpoint. Never resurrect it.
        guard();
        const code = failure.safeParse(error instanceof Error ? error.message : undefined);
        save(file, { ...state, status: 'failed', revision: randomUUID(), error: code.success ? code.data : 'provider' });
      } finally { active = undefined; }
    }
    queueMicrotask(() => {
      // If even saving failure is impossible, leave the previous durable checkpoint for recovery.
      void execute().catch(() => {});
    });
    return structuredClone(state);
  }

  function mutation(id: string, body: unknown) {
    const run = lookup(id);
    const request = revisionBody.safeParse(body);
    if (!request.success) throw new Error('invalid');
    const state = read(run);
    if (request.data.revision !== state.revision) throw new Error('stale');
    return { state, run, file: fileFor(run.fingerprint) };
  }
  function cancel(id: string, body: unknown): State {
    const { state, file } = mutation(id, body);
    if (state.status !== 'running' || active?.file !== file || active.revision !== state.revision) {
      throw new Error('stale');
    }
    try { return save(file, { ...state, status: 'cancelled', revision: randomUUID() }); }
    finally { active.controller.abort(); }
  }
  function remove(id: string, body: unknown): State {
    const { state, run, file } = mutation(id, body);
    if (state.status === 'running' && active?.file === file) active.controller.abort();
    storage(() => fs.rmSync(file, { force: true }));
    emptyRevisions.delete(run.fingerprint);
    return read(run);
  }
  function prune(): void {
    let failed = false;
    if (active && path.dirname(active.file) === directory && !active.controller.signal.aborted) {
      try { active.guard(); } catch (error) {
        if (!(error instanceof Error && error.message === 'stale')) failed = true;
      }
    }
    const { groups, duplicates } = storage(() => index(deps.records()));
    const live = new Set<string>();
    for (const parts of groups.values()) {
      try { live.add(group(parts, duplicates).fingerprint); } catch { /* Incomplete runs cannot own results. */ }
    }
    for (const key of emptyRevisions.keys()) if (!live.has(key)) emptyRevisions.delete(key);
    storage(() => {
      ensurePrivate();
      for (const name of fs.readdirSync(directory)) {
        const match = /^([a-f0-9]{64})\.summary\.json(\.[a-f0-9-]{36}\.tmp)?$/.exec(name);
        if (!match || (!match[2] && live.has(match[1]))) continue;
        const file = path.join(directory, name);
        if (active?.file === file) active.controller.abort();
        try { fs.unlinkSync(file); } catch { failed = true; }
      }
    });
    if (failed) throw new Error('storage');
  }
  return { get, start, cancel, remove, prune };
}
