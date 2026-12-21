import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';
import { blocked } from './protection.js';

// Per Node process. Count both public validation and guest signaling, including
// successful joins. Give shared classroom networks a larger valid-code budget.
interface Window { until: number; attempts: number; failures: number }
const addresses = new Map<string, Window>();
const sockets = new WeakMap<object, Window>();
const fresh = (now: number): Window => ({ until: now + 60_000, attempts: 0, failures: 0 });

export function address(req: IncomingMessage): string {
  if (process.env.TRUST_INVITE_PROXY === '1') {
    // Only the nearest hop appended by our private nginx is trusted.
    const client = req.headers['x-forwarded-for']?.toString();
    const last = client?.slice(client.lastIndexOf(',') + 1).trim();
    if (last && isIP(last)) return last;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

let total = fresh(0);

export function allowInvite(req: IncomingMessage, valid: boolean, socket?: object): boolean {
  const now = Date.now();
  const ip = address(req);
  // Insertion order is also expiration order for these fixed windows.
  let swept = 0;
  for (const [key, entry] of addresses) {
    if (++swept > 8) break;
    if (entry.until > now) break;
    addresses.delete(key);
  }
  let source = addresses.get(ip);
  if (source && source.until <= now) {
    addresses.delete(ip);
    source = undefined;
  }
  if (!source) {
    if (addresses.size >= 10000) return blocked();
    source = fresh(now);
    addresses.set(ip, source);
  }
  if (source.failures >= 20 || ++source.attempts > 1200) return blocked();
  if (socket) {
    let current = sockets.get(socket);
    if (!current || current.until <= now) {
      current = fresh(now);
      sockets.set(socket, current);
    }
    if (++current.attempts > 10) return blocked();
  }
  if (total.until <= now) total = fresh(now);
  if (++total.attempts > 12_000) return blocked();
  if (!valid) source.failures++;
  return true;
}
