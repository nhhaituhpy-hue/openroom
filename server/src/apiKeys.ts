import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { validateSession } from './auth.js';
import { sessionCookie } from './browserSession.js';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';
import { store } from './store.js';

export interface AgentKey {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
}
interface StoredKey extends AgentKey { digest: string; uses: number[] }
interface Event { at: number; keyId: string; action: string; result: string; roomId?: string }
interface Snapshot { owner: string; keys: StoredKey[]; audit: Event[]; invalid: number[] }
const file = join(config.dataDir, 'api-keys.json');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const owner = () => sha256(JSON.stringify([store.data.admin.email, store.data.admin.setupAt]));

function publicKey({ id, name, scopes, createdAt, expiresAt, lastUsedAt, revokedAt }: StoredKey): AgentKey {
  return { id, name, scopes, createdAt, expiresAt, lastUsedAt, revokedAt };
}

const label = /^[a-z][a-z0-9_.:/-]{0,31}$/;
const room = /^[a-f0-9]{16}$/;
const id = /^[a-f0-9]{32}$/;
const digest = /^[a-f0-9]{64}$/;
const matches = (v: unknown, pattern: RegExp) => typeof v === 'string' && pattern.test(v);
const timestamp = (v: number) => Number.isSafeInteger(v) && v >= 0;
const windowValid = (times: number[], limit: number) => Array.isArray(times) && times.length <= limit && times.every(timestamp);

const allowed = ['rooms:read', 'rooms:write', 'invites:write', 'schedule:publish'];
const year = 365 * 86400_000;
function validName(value: unknown): value is string {
  return typeof value === 'string' && !/\p{Cc}/u.test(value) && value.trim().length > 0 && value.trim().length <= 64;
}
function validScopes(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(scope => allowed.includes(scope)) &&
    (!value.includes('schedule:publish') || value.includes('rooms:write')) &&
    new Set(value).size === value.length;
}
function active(key: AgentKey, now: number) {
  return key.revokedAt === null && key.expiresAt > now;
}

function validKey(k: StoredKey): boolean {
  return matches(k.id, id) && matches(k.digest, digest) && validName(k.name) && k.name === k.name.trim() &&
    validScopes(k.scopes) && timestamp(k.createdAt) && timestamp(k.expiresAt) &&
    k.expiresAt > k.createdAt && k.expiresAt <= k.createdAt + year &&
    (k.lastUsedAt === null || (timestamp(k.lastUsedAt) && k.lastUsedAt < k.expiresAt)) &&
    (k.revokedAt === null || timestamp(k.revokedAt)) && windowValid(k.uses, 60) && Object.keys(k).length === 9;
}

function validEvent(e: Event): boolean {
  return timestamp(e.at) && (e.keyId === 'unknown' || matches(e.keyId, id)) &&
    matches(e.action, label) && matches(e.result, label) && (e.roomId === undefined || matches(e.roomId, room)) &&
    Object.keys(e).length === (e.roomId === undefined ? 4 : 5);
}

function valid(state: Snapshot): boolean {
  return matches(state.owner, digest) && Array.isArray(state.keys) && state.keys.length <= 500 &&
    state.keys.every(validKey) && new Set(state.keys.map(k => k.id)).size === state.keys.length &&
    new Set(state.keys.map(k => k.digest)).size === state.keys.length && Array.isArray(state.audit) &&
    state.audit.length <= 500 && state.audit.every(validEvent) && windowValid(state.invalid, 20) &&
    Object.keys(state).length === 4;
}

// A request mutates only its own snapshot, synchronously through atomic replacement.
// Missing at first use is an empty installation; never recreate a vanished store.
let initialized = false;
function load(): Snapshot {
  const data = readPrivate(file);
  if (!data && !initialized) return { owner: owner(), keys: [], audit: [], invalid: [] };
  initialized = true;
  if (!data) throw new Error('Missing API key store');
  try {
    const state: Snapshot = JSON.parse(data.toString('utf8'));
    if (valid(state)) return state;
  } catch { /* JSON diagnostics can contain credential material. */ }
  throw new Error('Invalid API key store');
}

function save(state: Snapshot): void {
  if (!store.data.admin.configured || state.owner !== owner()) throw new Error('API key owner mismatch');
  writePrivate(file, JSON.stringify(state));
  initialized = true;
}

function commit(state: Snapshot, keyId: string, action: string, result: string, roomId?: string): void {
  state.audit.unshift({ at: Date.now(), keyId, action, result, roomId });
  state.audit.splice(500);
  save(state);
}

async function readInput(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let data = '';
  req.setEncoding('utf8');
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if (data.length + part.length > 4096) {
      req.resume();
      return null;
    }
    data += part;
  }
  const value = JSON.parse(data);
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

export async function handleKeys(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  function send(status: number, body: unknown) {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }
  const deny = () => send(401, { error: 'unauthorized' });
  const missing = () => send(404, { error: 'not-found' });
  const session = validateSession(sessionCookie(req));
  if (!store.data.admin.configured || session?.role !== 'admin') return deny();
  const path = req.url?.split('?')[0];
  const root = path === '/api/admin/keys';
  const match = path?.match(/^\/api\/admin\/keys\/([a-f0-9]{32})(\/rotate)?$/);
  const rotate = req.method === 'POST' && !!match?.[2];
  const revoke = req.method === 'DELETE' && match && !match[2];
  if (!(root && (req.method === 'GET' || req.method === 'POST')) && !rotate && !revoke) return missing();
  const input = req.method === 'POST' ? await readInput(req).catch(() => null) : {};
  if (!store.data.admin.configured || validateSession(sessionCookie(req)) !== session) return deny();
  const fields = rotate ? [] : ['name', 'scopes', 'expiresAt'];
  if (!input || Object.keys(input).some(k => !fields.includes(k))) {
    return send(400, { error: 'invalid-request' });
  }
  try {
    const state = load();
    if (state.owner !== owner()) return send(500, { error: 'storage' });
    if (req.method === 'GET') return send(200, { ok: true, keys: state.keys.map(publicKey), audit: state.audit });
    const now = Date.now();
    const old = match && state.keys.find(key => key.id === match[1]);
    if (match && (!old || old.revokedAt !== null || (rotate && !active(old, now)))) return missing();
    if (old) {
      old.revokedAt = now;
      if (revoke) {
        commit(state, old.id, 'revoke', 'ok');
        return send(200, { ok: true });
      }
    }
    const { name, scopes, expiresAt } = old || input;
    if (!validName(name)) return send(400, { error: 'invalid-name' });
    if (!validScopes(scopes)) return send(400, { error: 'invalid-scopes' });
    if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + year) {
      return send(400, { error: 'invalid-expiry' });
    }
    if (state.keys.filter(k => active(k, now)).length >= 100) return send(429, { error: 'limit' });
    const secret = randomBytes(32).toString('base64url');
    const key: StoredKey = { id: randomBytes(16).toString('hex'), digest: sha256(secret), uses: [], name: name.trim(),
      scopes, createdAt: now, expiresAt, lastUsedAt: null, revokedAt: null };
    state.keys.unshift(key);
    // Bound historical metadata without ever evicting a live credential.
    if (state.keys.length > 500) {
      const oldest = [...state.keys].reverse().find(k => !active(k, now));
      if (oldest) state.keys.splice(state.keys.indexOf(oldest), 1);
    }
    commit(state, key.id, rotate ? 'rotate' : 'create', 'ok');
    send(200, { ok: true, key: publicKey(key), secret });
  } catch {
    send(500, { error: 'storage' });
  }
}

// Node may discard duplicate Authorization fields in the normalized headers.
function bearerDigest(req: IncomingMessage): string | undefined {
  const value = req.headers.authorization;
  if (typeof value !== 'string') return;
  const distinct = req.headersDistinct?.authorization;
  if (distinct && (distinct.length !== 1 || distinct[0] !== value)) return;
  const raw = req.rawHeaders ?? [];
  let seen = false;
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i].toLowerCase() !== 'authorization') continue;
    if (seen || raw[i + 1] !== value) return;
    seen = true;
  }
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(value);
  return match ? sha256(match[1]) : undefined;
}

export function authenticateAgent(req: IncomingMessage): AgentKey | 401 | 429 {
  if (!store.data.admin.configured) return 401;
  const state = load();
  if (state.owner !== owner()) return 401;
  const digest = bearerDigest(req);
  const key = digest ? state.keys.find(k => k.digest === digest) : undefined;
  const now = Date.now();
  const recent = (at: number) => at > now - 60_000;
  if (!key || !active(key, now)) {
    // One global invalid budget avoids attacker-controlled buckets. Successful
    // requests have independent windows, even behind a shared reverse proxy.
    state.invalid = state.invalid.filter(recent);
    if (state.invalid.length >= 20) return limited(state, 'unknown');
    state.invalid.push(now);
    commit(state, key?.id ?? 'unknown', 'auth', 'unauthorized');
    return 401;
  }
  key.uses = key.uses.filter(recent);
  if (key.uses.length >= 60) return limited(state, key.id);
  key.uses.push(now);
  key.lastUsedAt = now;
  save(state);
  return publicKey(key);
}

export function agentActive(key: AgentKey): boolean {
  if (!store.data.admin.configured) return false;
  const state = load();
  return state.owner === owner() && state.keys.some(k => k.id === key.id && active(k, Date.now()));
}

// Coalesce repeated denials so one over-budget sender cannot force unlimited
// synchronous disk writes or immediately displace the entire audit trail.
function limited(state: Snapshot, keyId: string): 429 {
  if (!state.audit.some(e => e.keyId === keyId && e.action === 'auth' && e.result === 'rate-limited' && e.at > Date.now() - 60_000)) {
    commit(state, keyId, 'auth', 'rate-limited');
  }
  return 429;
}

export function auditAgent(key: AgentKey, action: string, result: string, roomId?: string): void {
  const state = load();
  if (!state.keys.some(k => k.id === key.id)) throw new Error('Unknown API key');
  commit(state, key.id, matches(action, label) ? action : 'unknown', matches(result, label) ? result : 'unknown',
    matches(roomId, room) ? roomId : undefined);
}
