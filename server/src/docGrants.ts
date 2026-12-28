// RP-35: time-limited access to one document, before or after the meeting.
// A grant is a random token whose hash is what we keep; it stops working at
// its expiry or when the host revokes it, and a room invite code is never a
// document credential.
import { createHash, randomBytes } from 'node:crypto';

export interface DocGrant {
  id: string;
  to: string;
  tokenHash: string;
  expiresAt: number;
  createdAt: number;
  revokedAt?: number;
}

export const GRANT_MAX_MS = 90 * 24 * 3600_000;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newGrantToken(): string {
  return randomBytes(24).toString('hex');
}

// `to` is a label for whom the link is for; it is not checked against an
// account, so it must stay short and printable.
export function normalizeGrant(input: unknown, now: number): { to: string; expiresAt: number } | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const to = typeof raw.to === 'string' ? raw.to.trim().slice(0, 120) : '';
  if (/[\p{Cc}]/u.test(to)) return null;
  const expiresAt = Number(raw.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + GRANT_MAX_MS) return null;
  return { to, expiresAt };
}

export function grantActive(grant: DocGrant, now: number): boolean {
  return grant.revokedAt === undefined && now < grant.expiresAt;
}

export type GrantLookup =
  | { ok: true; grant: DocGrant }
  | { ok: false; reason: 'unknown' | 'expired' | 'revoked' };

export function findGrant(grants: DocGrant[] | undefined, token: string, now: number): GrantLookup {
  if (!token || token.length < 32 || token.length > 128) return { ok: false, reason: 'unknown' };
  const hash = hashToken(token);
  const grant = (grants ?? []).find((g) => g.tokenHash === hash);
  if (!grant) return { ok: false, reason: 'unknown' };
  if (grant.revokedAt !== undefined) return { ok: false, reason: 'revoked' };
  if (now >= grant.expiresAt) return { ok: false, reason: 'expired' };
  return { ok: true, grant };
}
