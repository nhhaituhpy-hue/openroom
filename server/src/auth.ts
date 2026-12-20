import crypto from 'node:crypto';
import { config } from './config.js';
import { logger } from './logger.js';
import { store } from './store.js';
import { mailKey } from './mailVault.js';
import { sendSmtpEmail } from './smtp.js';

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
  const from = store.data.admin.fromEmail || config.fromEmail;
  // Self-hosted SMTP wins over Resend so OTP/invite mail need not leave
  // infrastructure the operator controls.
  if (config.smtpHost) return sendSmtpEmail(to, subject, html, from);
  const apiKey = mailKey();
  if (!apiKey) return { ok: false, error: 'email-not-configured' };
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, html }),
    });
    return resp.ok ? { ok: true } : { ok: false, error: 'resend-rejected' };
  } catch {
    return { ok: false, error: 'resend-failed' };
  }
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
      `<p>Bạn được mời tham gia một phòng họp / lớp học trực tuyến trên OpenRoom.</p>` +
      `<p>You're invited to an online meeting / class on OpenRoom.</p>` +
      `<p style="margin:24px 0"><a href="${inviteUrl}" style="background:#5b8cff;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">Tham gia ngay · Join now</a></p>` +
      `<p style="color:#666">Link mời: <a href="${inviteUrl}">${inviteUrl}</a><br>Mã mời · Invite code: <b style="letter-spacing:2px">${inviteCode}</b></p>` +
      `<p style="color:#888;font-size:13px">Nhập tên của bạn để vào phòng; muốn phát biểu hãy bấm “Xin phát biểu”.<br>` +
      `Join with your name; click “Raise hand” when you want to speak.</p>`,
  );
}

// --- Domain allowlist --------------------------------------------------------

export function emailDomain(email: string): string {
  return email.split('@')[1]?.toLowerCase() ?? '';
}

export function isEmailAllowed(email: string): boolean {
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
const otpRate = new Map<string, number>(); // email -> lastSentAt (in-memory throttle)

export function pruneAuth(): void {
  const now = Date.now();
  for (const [id, session] of sessions) if (now >= session.expiresAt) sessions.delete(id);
  for (const [email, otp] of challenges) if (now >= otp.expiresAt) challenges.delete(email);
  for (const [email, at] of otpRate) if (now - at >= config.otpRateLimitMs) otpRate.delete(email);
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
  // Only the admin email or a domain-allowlisted address may authenticate.
  if (clean !== store.data.admin.email && !isEmailAllowed(clean)) {
    return { ok: false, error: 'email-not-allowed' };
  }

  const last = otpRate.get(clean) ?? 0;
  if (Date.now() - last < config.otpRateLimitMs) return { ok: false, error: 'rate-limited' };
  const at = Date.now();
  otpRate.set(clean, at);
  challenges.delete(clean);
  const code = generateOtp();
  const sent = await sendOtpEmail(clean, code);
  // Never activate a failed, expired or superseded delivery.
  if ((!sent.ok && !config.logOtp) || otpRate.get(clean) !== at || Date.now() >= at + config.otpTtlMs) {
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
  // Invalidate the whole set before closing sockets. Logout never needs a disk write.
  const revoked: Session[] = [];
  for (const [id, session] of sessions) {
    if (all ? session.email === current.email : session === current) {
      sessions.delete(id);
      revoked.push(session);
    }
  }
  for (const session of revoked) {
    for (const close of listeners.get(session) ?? []) close();
  }
}
