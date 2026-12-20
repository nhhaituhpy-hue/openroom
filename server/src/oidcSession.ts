import type http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.js';
import { store, type Session } from './store.js';
import { isEmailAllowed } from './auth.js';

// Adapter for the bearer-based baseline. Replace with the shared browser session
// issuer/reader when cookie auth lands. Provider credentials never enter this API.
const name = '__Host-openroom-session';
const attributes = 'HttpOnly; Secure; Path=/; SameSite=Strict';
const sessions = new Map<string, Session>();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function cookie(headers: http.IncomingHttpHeaders, key: string): string | undefined {
  const values = headers.cookie?.split(';').map(v => v.trim()).filter(v => v.startsWith(key + '='));
  if (values?.length === 1) return values[0].slice(key.length + 1);
}

export function issueBrowserSession(identity: Pick<Session, 'role' | 'email'>, headers: http.IncomingHttpHeaders): string {
  const now = Date.now();
  for (const [key, s] of sessions) if (s.expiresAt <= now) sessions.delete(key);
  if (sessions.size >= 10_000) throw new Error('busy');
  const previous = cookie(headers, name);
  if (previous) sessions.delete(digest(previous));
  const value = randomBytes(32).toString('base64url');
  const ttl = Math.min(config.sessionTtlMs, 3600_000);
  sessions.set(digest(value), { ...identity, expiresAt: now + ttl });
  return `${name}=${value}; ${attributes}; Max-Age=${Math.floor(ttl / 1000)}`;
}

export function browserSession(headers: http.IncomingHttpHeaders, origin: string | undefined, socket = false): Session | null {
  if (!origin || (headers.origin !== undefined && headers.origin !== origin)) return null;
  if (socket ? headers.origin !== origin : headers['x-openroom-session'] !== '1' || headers['sec-fetch-site'] !== 'same-origin') return null;
  const value = cookie(headers, name);
  const session = value && sessions.get(digest(value));
  if (!session || session.expiresAt <= Date.now()) return null;
  const admin = session.email === store.data.admin.email;
  if (session.role === 'admin' ? !admin : admin || !isEmailAllowed(session.email)) {
    sessions.delete(digest(value));
    return null;
  }
  return session;
}

export function clearBrowserSession(headers: http.IncomingHttpHeaders, res: http.ServerResponse) {
  const value = cookie(headers, name);
  if (value) {
    sessions.delete(digest(value));
    res.setHeader('set-cookie', `${name}=; ${attributes}; Max-Age=0`);
  }
}
