import { enabled } from './directoryState.js';
import crypto from 'node:crypto';
import { config } from './config.js';
import { logger } from './logger.js';
import { store } from './store.js';
import { deliverMail, currentMail } from './mailTransport.js';

export interface Session {
  email: string;
  role: 'admin' | 'host';
  expiresAt: number;
  active: () => boolean;
}

interface OtpRecord {
  code: string;
  expiresAt: number;
  attempts: number;
}

// --- OTP -------------------------------------------------------------------

export function generateOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Alphabet without ambiguous characters (no 0/O, no 1/I). */
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateInviteCode(): string {
  const bytes = crypto.randomBytes(config.inviteCodeLength);
  let out = '';
  for (const b of bytes) out += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  return out;
}

export function generateRoomId(): string {
  return crypto.randomBytes(8).toString('hex');
}

// --- Email (own SMTP, or Resend as fallback) ---------------------------------------------------------

interface SendResult {
  ok: boolean;
  error?: string;
}

export async function sendEmail(to: string[], subject: string, html: string): Promise<SendResult> {
  return deliverMail(currentMail(), to, subject, html);
}

export async function sendOtpEmail(email: string, code: string): Promise<SendResult> {
  return sendEmail(
    [email],
    'Your OpenRoom verification code',
    `<p>Your OpenRoom verification code is:</p>` +
      `<h2 style="letter-spacing:4px">${code}</h2>` +
      `<p>It expires in ${Math.round(config.otpTtlMs / 60000)} minutes. ` +
      `If you didn't request this, ignore this email.</p>`,
  );
}

/** Email an invitation with the room name, invite code and join link. */
export async function sendInviteEmail(
  emails: string[],
  roomName: string,
  inviteCode: string,
  inviteUrl: string,
): Promise<SendResult> {
  return sendEmail(
    emails,
    `Mời tham gia / You're invited: ${roomName}`,
    `<h2 style="margin:0 0 12px">${roomName}</h2>` +
      `<p>Bạn được mời vào phòng trên OpenRoom.</p>` +
      `<p>You're invited to join a room on OpenRoom.</p>` +
      `<p style="margin:24px 0"><a href="${inviteUrl}" style="background:#5b8cff;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">Tham gia ngay · Join now</a></p>` +
      `<p style="color:#666">Liên kết mời · Invite link: <a href="${inviteUrl}">${inviteUrl}</a><br>Mã mời · Invite code: <b style="letter-spacing:2px">${inviteCode}</b></p>` +
      `<p style="color:#888;font-size:13px">Nhập tên của bạn để vào phòng; muốn phát biểu hãy bấm “Xin phát biểu”.<br>` +
      `Join with your name; click “Raise hand” when you want to speak.</p>`,
  );
}

// --- Domain allowlist --------------------------------------------------------

export function emailDomain(email: string): string {
  return email.split('@')[1]?.toLowerCase() ?? '';
}

export function isEmailAllowed(email: string): boolean {
  const directory = store.data.directory;
  const member = directory?.accounts.find(a => a.email === email);
  if (directory && member) return !!member.passwordHash && enabled(directory, member);
  if (directory?.managed) return false;
  const domain = emailDomain(email);
  if (!domain) return false;
  for (let d of store.data.admin.allowedDomains) {
    d = d.trim().toLowerCase();
    if (d === '') continue;
    if (d === '*') return true;
    if (d.startsWith('*.')) d = d.slice(2);
    if (domain === d || domain.endsWith('.' + d)) return true;
  }
  return false;
}

// --- OTP request / verify ----------------------------------------------------

// Restart invalidates all outstanding challenges and sessions.
const sessions = new Map<string, Session>();
const sessionKey = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const challenges = new Map<string, OtpRecord>();
// Object identity distinguishes superseded requests even within one millisecond.
const otpRate = new Map<string, { at: number }>();

export function pruneAuth(): void {
  const now = Date.now();
  for (const [id, session] of sessions) if (now >= session.expiresAt) sessions.delete(id);
  for (const [email, otp] of challenges) if (now >= otp.expiresAt) challenges.delete(email);
  for (const [email, { at }] of otpRate) if (now - at >= config.otpRateLimitMs) otpRate.delete(email);
}

export interface OtpRequestResult {
  ok: boolean;
  error?: string;
  debugCode?: string;
}

export async function requestOtp(email: string): Promise<OtpRequestResult> {
  const clean = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { ok: false, error: 'invalid-email' };
  if (!store.data.admin.configured) return { ok: false, error: 'admin-not-configured' };
  // Explicit accounts take precedence over domain rules.
  if (clean !== store.data.admin.email && !isEmailAllowed(clean)) {
    return { ok: false, error: 'email-not-allowed' };
  }

  const last = otpRate.get(clean)?.at ?? 0;
  if (Date.now() - last < config.otpRateLimitMs) return { ok: false, error: 'rate-limited' };
  const at = Date.now();
  const attempt = { at };
  otpRate.set(clean, attempt);
  challenges.delete(clean);
  const code = generateOtp();
  const sent = await sendOtpEmail(clean, code);
  // Never activate a failed, expired or superseded delivery.
  if ((!sent.ok && !config.logOtp) || otpRate.get(clean) !== attempt || Date.now() >= at + config.otpTtlMs) {
    logger.warn('[otp] delivery failed or expired');
    return { ok: false, error: 'email-send-failed' };
  }
  challenges.set(clean, { code, expiresAt: at + config.otpTtlMs, attempts: 0 });
  return config.logOtp ? { ok: true, debugCode: code } : { ok: true };
}

export interface OtpVerifyResult {
  ok: boolean;
  token?: string;
  role?: 'admin' | 'host';
  error?: string;
}

export function verifyOtp(email: string, code: string): OtpVerifyResult {
  const clean = email.trim().toLowerCase();
  const rec = challenges.get(clean);
  if (!rec) return { ok: false, error: 'no-code' };
  if (Date.now() >= rec.expiresAt) {
    challenges.delete(clean);
    return { ok: false, error: 'expired' };
  }
  if (rec.attempts >= config.otpMaxAttempts) {
    challenges.delete(clean);
    return { ok: false, error: 'too-many-attempts' };
  }
  if (rec.code !== String(code).trim()) {
    rec.attempts++;
    return { ok: false, error: 'invalid-code' };
  }

  challenges.delete(clean);
  if (clean !== store.data.admin.email && !isEmailAllowed(clean)) return { ok: false, error: 'email-not-allowed' };
  const role: 'admin' | 'host' = clean === store.data.admin.email ? 'admin' : 'host';
  return { ok: true, token: issueSession(clean, role), role };
}

// --- Sessions -----------------------------------------------------------------

// Return the raw value only to the cookie issuer; retain only its digest.
export function issueSession(email: string, role: Session['role'], ttlMs = config.sessionTtlMs): string {
  const token = crypto.randomBytes(32).toString('hex');
  const id = sessionKey(token);
  const expiresAt = Date.now() + ttlMs;
  sessions.set(id, { email, role, expiresAt, active: () => {
    if (!sessions.has(id) || Date.now() >= expiresAt) return false;
    const admin = email === store.data.admin.email;
    return role === 'admin' ? admin : !admin && isEmailAllowed(email);
  } });
  return token;
}

export function validateSession(token: string | undefined): Session | null {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  const id = sessionKey(token);
  const session = sessions.get(id);
  if (!session) return null;
  if (!session.active()) {
    sessions.delete(id);
    return null;
  }
  return session;
}

// Session object identity is stable for the life of this single-writer process.
// Revoke immediately; don't wait for a host to send the next event.
const listeners = new WeakMap<Session, Set<() => void>>();

export function watchSession(session: Session, close: () => void): () => void {
  const active = listeners.get(session) ?? new Set<() => void>();
  listeners.set(session, active);
  active.add(close);
  // Long operator-configured lifetimes may exceed Node's timer limit.
  const schedule = (): NodeJS.Timeout => {
    const ms = Math.max(1, session.expiresAt - Date.now());
    return setTimeout(() => {
      if (Date.now() >= session.expiresAt) close();
      else timer = schedule();
    }, Math.min(ms, 2_147_483_647)).unref();
  };
  let timer = schedule();
  return () => {
    clearTimeout(timer);
    active.delete(close);
  };
}

export function revokeSession(token: string | undefined, all = false): void {
  const current = validateSession(token);
  if (!current) return;
  revokeMatching(session => all ? session.email === current.email : session === current);
}

// OIDC has no verified email until the exchange completes. Reject any flow
// spanning an access change, including a disable followed by a re-enable.
let generation = 0;
export function loginGeneration(): number { return generation; }

export function invalidateLogins(affected: (email: string) => boolean): void {
  generation++;
  for (const email of challenges.keys()) if (affected(email)) challenges.delete(email);
  for (const email of otpRate.keys()) if (affected(email)) otpRate.delete(email);
  revokeMatching(session => affected(session.email));
}

function revokeMatching(matches: (session: Session) => boolean): void {
  // Invalidate the whole set before closing sockets. Logout never needs a disk write.
  const revoked: Session[] = [];
  for (const [id, session] of sessions) {
    if (matches(session)) {
      sessions.delete(id);
      revoked.push(session);
    }
  }
  for (const session of revoked) {
    for (const close of listeners.get(session) ?? []) {
      try { close(); } catch { logger.warn('[auth] could not close a revoked socket'); }
    }
  }
}
