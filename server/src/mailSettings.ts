import { isDeepStrictEqual } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mailbox, sender } from './adminFields.js';
import { validateSession } from './auth.js';
import { sessionCookie } from './browserSession.js';
import { currentMail, deliverMail, effectiveMail } from './mailTransport.js';
import { saveMailSettings, type SavedMail } from './mailVault.js';
import { store } from './store.js';

export { effectiveMail } from './mailTransport.js';
type Draft = Record<string, unknown>;
let sending = false;

async function readDraft(req: IncomingMessage): Promise<Draft | undefined> {
  let bytes = 0;
  const parts: Buffer[] = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 8192) { req.resume(); return; }
    parts.push(chunk);
  }
  if (!bytes) return {};
  const input = JSON.parse(Buffer.concat(parts).toString());
  if (input && typeof input === 'object' && !Array.isArray(input)) return input;
}

function candidate(input: Draft, saved: ReturnType<typeof currentMail>): SavedMail | undefined {
  const { provider, from, host, port } = input;
  if (typeof from !== 'string' || from.length > 320 || !sender(from)) return;
  const only = (...fields: string[]) => Object.keys(input).every(k => fields.includes(k));
  if (provider === 'resend' && only('provider', 'from', 'apiKey')) {
    const apiKey = input.apiKey === undefined || input.apiKey === ''
      ? saved.source === 'admin' && saved.provider === 'resend' && saved.apiKey : input.apiKey;
    if (typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_-]{18,150}$/.test(apiKey)) return;
    return { provider, from: from.trim(), apiKey };
  }
  if (provider !== 'smtp' || !only('provider', 'from', 'host', 'port', 'user', 'password') ||
      typeof host !== 'string' || !mailbox(`x@${host}`) || host.includes('@') ||
      (port !== 465 && port !== 587)) return;
  const name = host.toLowerCase();
  let { user, password } = input;
  // Never transfer stored credentials to a new endpoint or a different user.
  if ((user === undefined || user === '') && (password === undefined || password === '') &&
      saved.provider === 'smtp' && !('operator' in saved) && saved.host === name && saved.port === port) {
    ({ user, password } = saved);
  }
  if (typeof user !== 'string' || !user.trim() || user.length > 254 || typeof password !== 'string' ||
      !password.trim() || password.length > 1024 || /[\x00-\x1f\x7f]/.test(user + password)) return;
  return { provider, from: from.trim(), host: name, port, user: user.trim(), password };
}

// The API dispatcher applies the normal same-origin and X-OpenRoom checks.
export async function mailSettings(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = (status: number, error?: string) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(error ? { error } : { ok: true, ...effectiveMail(), canDisable: !!store.data.admin.passwordHash }));
  };
  const owner = validateSession(sessionCookie(req));
  if (owner?.role !== 'admin' || !store.data.admin.configured || !mailbox(owner.email)) return reply(401, 'unauthorized');
  const active = () => validateSession(sessionCookie(req)) === owner && store.data.admin.configured;
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  const test = path === '/api/admin/mail/test' && req.method === 'POST';
  if (path === '/api/admin/mail' && req.method === 'GET') return reply(200);
  if (!test && (path !== '/api/admin/mail' || !['PUT', 'DELETE'].includes(req.method ?? ''))) return reply(405, 'method');
  if (sending) return reply(409, 'busy');
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (type && type !== 'application/json') return reply(415, 'invalid-settings');
  const input = await readDraft(req).catch(() => undefined);
  if (!active()) return reply(401, 'unauthorized');
  if (!input || (Object.keys(input).length && !type)) return reply(400, 'invalid-settings');
  if (sending) return reply(409, 'busy');
  const saved = currentMail();
  if (saved.source === 'locked') return reply(503, 'locked');
  if (req.method === 'DELETE') {
    if (Object.keys(input).length) return reply(400, 'invalid-settings');
    if (!store.data.admin.passwordHash) return reply(409, 'password-required');
    try { saveMailSettings({ provider: 'none' }); }
    catch { return reply(503, 'storage'); }
    return reply(200);
  }
  const draft = candidate(input, saved);
  const mail = test && !Object.keys(input).length ? saved : draft;
  if (!mail || mail.provider === 'none') return reply(400, 'invalid-settings');
  const previousFrom = store.data.admin.fromEmail;
  sending = true;
  try {
    const result = await deliverMail(mail, [owner.email], 'OpenRoom · Email check / Kiểm tra email',
      '<p>OpenRoom · Test message / Thư kiểm tra.</p>', true, active);
    if (!active()) return reply(401, 'unauthorized');
    if (!result.ok) return reply(422, result.error === 'smtp-destination' || result.error === 'tls-required'
      ? result.error : 'delivery');
    if (!test && draft && draft.provider !== 'none') {
      const latest = currentMail();
      if (latest.source === 'locked') return reply(503, 'locked');
      if (store.data.admin.fromEmail !== previousFrom || !isDeepStrictEqual(saved, latest)) return reply(409, 'conflict');
      saveMailSettings(draft, () => store.commitAdmin({ ...store.data.admin, fromEmail: draft.from }));
    }
    return reply(200);
  } catch { return reply(503, 'storage'); }
  finally { sending = false; }
}
