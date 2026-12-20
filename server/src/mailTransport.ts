import { config } from './config.js';
import { store } from './store.js';
import { mailKey, readMailSettings, type SavedMail } from './mailVault.js';
import { sendSmtpEmail } from './smtp.js';

// The environment transport is deliberately distinct from a browser-supplied
// SMTP destination. Never reuse its credentials in a dashboard draft.
type Transport = SavedMail | { provider: 'smtp'; from: string; operator: true };
export function currentMail(): Transport & { source: 'admin' | 'server' | 'locked' | 'none' } {
  const from = store.data.admin.fromEmail || config.fromEmail;
  try {
    const override = readMailSettings();
    if (override) return { ...override, source: 'admin' };
  } catch { return { provider: 'none', source: 'locked' }; }
  if (config.smtpHost) return { provider: 'smtp', from, operator: true, source: 'server' };
  const apiKey = mailKey();
  if (apiKey) return { provider: 'resend', from, apiKey, source: 'server' };
  return { provider: 'none', source: 'none' };
}

// Explicit projection: never send the credential-bearing transport to a client.
export function effectiveMail() {
  const mail = currentMail();
  return {
    provider: mail.provider, source: mail.source,
    from: mail.provider === 'none' ? store.data.admin.fromEmail || config.fromEmail : mail.from,
    ...(mail.provider === 'smtp' && !('operator' in mail) ? { host: mail.host, port: mail.port } : {}),
  };
}

export async function deliverMail(mail: Transport, to: string[], subject: string, html: string,
  test = false, active = () => true): Promise<{ ok: boolean; error?: string }> {
  if (mail.provider === 'none') return { ok: false, error: 'email-not-configured' };
  if (mail.provider === 'smtp') {
    if (test && 'operator' in mail && !config.smtpSecure && !config.smtpStartTls) {
      return { ok: false, error: 'tls-required' };
    }
    return sendSmtpEmail(to, subject, html, mail.from, 'operator' in mail ? undefined : mail, active);
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${mail.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: mail.from, to, subject, html }),
    });
    if (!response.ok) return { ok: false, error: 'resend-rejected' };
    if (test) {
      const result = await response.json() as { id?: unknown };
      if (typeof result?.id !== 'string' || !result.id.trim()) return { ok: false, error: 'resend-rejected' };
    }
    return { ok: true };
  } catch { return { ok: false, error: 'resend-failed' }; }
}
