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

export function sessionCookie(req: IncomingMessage): string | undefined {
  const matches = (req.headers.cookie ?? '').split(';').map(s => s.trim()).filter(s => s.startsWith(`${name}=`));
  if (matches.length !== 1) return undefined;
  return matches[0].slice(name.length + 1);
}

export function setSessionCookie(res: ServerResponse, token = ''): void {
  const seconds = token ? config.sessionTtlMs / 1000 : 0;
  res.setHeader('Set-Cookie', `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`);
}
