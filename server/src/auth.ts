import crypto from 'node:crypto';
import { config } from './config.js';
import { logger } from './logger.js';
import { store } from './store.js';
import { sendSmtpEmail } from './smtp.js';
import type { Session } from './store.js';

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
  const apiKey = config.resendApiKey || store.data.admin.resendApiKey;
  if (!apiKey) return { ok: false, error: 'email-not-configured' };
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to, subject, html }),
    });
    if (!resp.ok) {
      const text = await resp.text();
      return { ok: false, error: `Resend ${resp.status}: ${text.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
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

const otpRate = new Map<string, number>(); // email -> lastSentAt (in-memory throttle)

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
  otpRate.set(clean, Date.now());

  const code = generateOtp();
  store.data.otp[clean] = {
    code,
    expiresAt: Date.now() + config.otpTtlMs,
    attempts: 0,
    lastSentAt: Date.now(),
  };
  store.save();

  if (config.logOtp) {
    logger.info(`[otp] verification code for ${clean}: ${code} (LOG_OTP enabled — dev only)`);
  }

  const sent = await sendOtpEmail(clean, code);
  if (!sent.ok) {
    logger.warn(`[otp] failed to email ${clean}: ${sent.error}`);
    // In dev/log mode still allow the flow to proceed (the code is on the console).
    return config.logOtp ? { ok: true, debugCode: code } : { ok: false, error: 'email-send-failed' };
  }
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
  const rec = store.data.otp[clean];
  if (!rec) return { ok: false, error: 'no-code' };
  if (Date.now() > rec.expiresAt) {
    delete store.data.otp[clean];
    store.save();
    return { ok: false, error: 'expired' };
  }
  if (rec.attempts >= config.otpMaxAttempts) {
    delete store.data.otp[clean];
    store.save();
    return { ok: false, error: 'too-many-attempts' };
  }
  if (rec.code !== String(code).trim()) {
    rec.attempts++;
    store.save();
    return { ok: false, error: 'invalid-code' };
  }

  delete store.data.otp[clean];
  const role: 'admin' | 'host' = clean === store.data.admin.email ? 'admin' : 'host';
  return { ok: true, token: issueSession(clean, role), role };
}

// --- Sessions -----------------------------------------------------------------

// Use a distinct namespace: old plaintext bearer rows must never work as cookies.
function sessionKey(token: string): string {
  return 'cookie:' + crypto.createHash('sha256').update(token).digest('hex');
}

// Both login methods issue the same opaque cookie; never return it in JSON.
export function issueSession(email: string, role: Session['role'], ttlMs = config.sessionTtlMs): string {
  const token = crypto.randomBytes(32).toString('hex');
  const key = sessionKey(token);
  store.data.sessions[key] = { email, role, expiresAt: Date.now() + ttlMs };
  try {
    store.save();
  } catch (error) {
    delete store.data.sessions[key];
    throw error;
  }
  return token;
}

export function validateSession(token: string | undefined): Session | null {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const session = store.data.sessions[sessionKey(token)];
  if (!session || !(Date.now() < session.expiresAt)) return null;
  const admin = session.email === store.data.admin.email;
  if (session.role === 'admin' ? !admin : admin || !isEmailAllowed(session.email)) return null;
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
  const sessions = store.data.sessions;
  const revoked = Object.entries(sessions).filter(([, session]) =>
    all ? session.email === current.email : session === current,
  );
  for (const [key] of revoked) delete sessions[key];
  try {
    store.save();
  } catch (error) {
    // Preserve the original objects and their live watchers for a retry.
    for (const [key, session] of revoked) sessions[key] = session;
    throw error;
  }
  for (const [, session] of revoked) {
    for (const close of listeners.get(session) ?? []) close();
  }
}
