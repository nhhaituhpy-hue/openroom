import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from './config.js';

const name = '__Host-openroom';

// Match the browser's public Host (including port), not untrusted forwarded headers.
// Only local development may use an HTTP origin. Never downgrade cookie flags.
export function sameOrigin(req: IncomingMessage): boolean {
  const { host, origin } = req.headers;
  if (!host || !origin) return false;
  if (origin === `https://${host}`) return true;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) && origin === `http://${host}`;
}

export function readCookie(req: IncomingMessage, name: string): string | undefined {
  const matches = (req.headers.cookie ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${name}=`));
  if (matches.length !== 1) return undefined;
  return matches[0].slice(name.length + 1);
}

export function sessionCookie(req: IncomingMessage): string | undefined {
  // Reject explicit foreign browser context even on reads. Same-origin GETs
  // need not carry Origin, and non-browser clients may omit Fetch Metadata.
  const site = req.headers['sec-fetch-site'];
  if ((req.headers.origin !== undefined && !sameOrigin(req)) || (site && site !== 'same-origin')) return;
  return readCookie(req, name);
}

export function sessionCookieHeader(token: string, ttlMs = config.sessionTtlMs): string {
  const seconds = token ? Math.floor(ttlMs / 1000) : 0;
  return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
}

export function setSessionCookie(res: ServerResponse, token = ''): void {
  res.setHeader('Set-Cookie', sessionCookieHeader(token));
}
