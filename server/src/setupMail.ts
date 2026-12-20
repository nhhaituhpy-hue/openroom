import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { config } from './config.js';
import { store } from './store.js';
import { hasMailVault, saveMailKey } from './mailVault.js';

let sending = false;

function enabled(): boolean {
  if (store.data.admin.configured || config.smtpHost || config.smtpUser || config.smtpPass ||
      config.resendApiKey || config.logOtp || hasMailVault()) return false;
  const { mailSetupOrigin: origin, mailSetupTo: to, mailSetupToken: token, mailVaultKey: vault } = config;
  if (!/^[a-f0-9]{64}$/.test(token) || !/^[a-f0-9]{64}$/.test(vault) || token === vault) return false;
  const address = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
  const sender = /^[^@,;<>\r\n]*<([^<>]+)>$/.exec(config.fromEmail)?.[1] ?? config.fromEmail;
  if (!address.test(to) || !process.env.FROM_EMAIL || !address.test(sender)) return false;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.origin === origin;
  } catch { return false; }
}

async function fields(req: IncomingMessage): Promise<URLSearchParams | undefined> {
  let bytes = 0;
  const parts: Buffer[] = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1024) return;
    parts.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(parts).toString());
}

// This endpoint alone accepts an absent Origin. Neither Host nor a private proxy
// is an authentication credential: always require the independent operator token.
export async function setupMail(req: IncomingMessage): Promise<number> {
  const { host, origin, 'sec-fetch-site': site } = req.headers;
  if (!enabled()) return 410;
  if (!host || `https://${host}` !== config.mailSetupOrigin) return 403;
  if ((origin !== undefined && origin !== config.mailSetupOrigin) || (site && site !== 'same-origin') ||
      req.headers['x-openroom'] !== '1') return 403;
  if (req.method === 'GET') return 200;
  if (req.method !== 'POST') return 405;
  const type = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return 415;
  const form = await fields(req);
  if (!form) return 413;
  if (form.size !== 2 || !form.has('token') || !form.has('key')) return 400;
  const token = form.get('token')!;
  if (!/^[a-f0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token), Buffer.from(config.mailSetupToken))) return 403;
  const key = form.get('key')!.trim();
  if (!/^re_[A-Za-z0-9_-]{18,150}$/.test(key)) return 400;
  if (sending) return 409;
  if (!enabled()) return 410;
  sending = true;
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: config.fromEmail, to: [config.mailSetupTo],
        subject: 'OpenRoom · Email check', text: 'OpenRoom · Test message / Thư kiểm tra.' }),
    });
    if (!response.ok) return 422;
    const result = await response.json() as { id?: unknown };
    if (typeof result?.id !== 'string' || !result.id.trim()) return 422;
    if (!enabled()) return 410;
    try { saveMailKey(key); }
    catch { return 503; }
    return 200;
  } catch { return 422; } // Never reflect provider diagnostics or request headers.
  finally { sending = false; }
}
