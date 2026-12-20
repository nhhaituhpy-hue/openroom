import { handleKeys } from './apiKeys.js';
import { handleMcp } from './mcp.js';
import { setupOpen, passwordWork, hashPassword, verifyPassword } from './owner.js';
import { allowedDomain, mailbox, sender, strongPassword } from './adminFields.js';
import fs from 'node:fs';
import { effectiveMail, mailSettings } from './mailSettings.js';
import { handleOidc, oidcSettings } from './oidc.js';
import { sameOrigin, sessionCookie, setSessionCookie } from './browserSession.js';
import {pipeline} from 'node:stream/promises';
import nodePath from 'node:path';
import type http from 'node:http';
import type { SfuManager } from './sfu/SfuManager.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { allowInvite } from './joinLimit.js';
import { activeInvite, expiry, freshCode, inviteEvents, replaceInvite } from './invites.js';
import { disconnectDrive, oauthReady, readRefreshToken, saveRefreshToken } from './driveVault.js';
import { store } from './store.js';
import { editSchedule, publicSchedule, ScheduleError, scheduleFields } from './schedule.js';
import { closeMeeting, createMeeting, reportClock, status } from './sessions.js';
import { buildOAuthUrl, exchangeCodeForToken, uploadToDrive, uploadWithRefreshToken } from './drive.js';
import {
  issueSession,
  generateRoomId,
  requestOtp,
  revokeSession,
  sendInviteEmail,
  validateSession,
  verifyOtp,
} from './auth.js';

function sendJson(res: http.ServerResponse, status: number, obj: unknown): true {
  res.writeHead(status, {
    'content-type': 'application/json',
  });
  res.end(JSON.stringify(obj));
  return true;
}

function readBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      data += c;
      if (data.length > 1_000_000) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('invalid-json'));
      }
    });
    req.on('error', reject);
  });
}

async function body(req: http.IncomingMessage): Promise<any | null> {
  try {
    return await readBody(req);
  } catch {
    return null;
  }
}

function redirectTo(res: http.ServerResponse, loc: string): true {
  res.writeHead(302, { location: loc, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end();
  return true;
}

/** Only the latest OAuth attempt can connect, and disconnect cancels pending exchanges. */
let pendingDriveOauth: { state: string; redirectUri: string; active: () => boolean; expiresAt: number } | undefined;
let driveGeneration = 0;

function mailStatus() {
  const { provider } = effectiveMail();
  return { emailProvider: provider, resendConfigured: provider === 'resend' };
}

function adminStatus() {
  const { email, allowedDomains, driveFolderId } = store.data.admin;
  let driveMode = 'none';
  try {
    if (readRefreshToken()) driveMode = 'oauth';
    else if (config.driveServiceAccount && driveFolderId) driveMode = 'service-account';
  } catch {
    driveMode = 'locked'; // No fallback to a different destination if the vault cannot open.
  }
  const driveConnected = driveMode === 'oauth' || driveMode === 'service-account';
  return { email, name: store.data.admin.name, hasPassword: !!store.data.admin.passwordHash,
    allowedDomains, fromEmail: effectiveMail().from, ...mailStatus(), driveFolderId, driveMode,
    driveConnected, driveConfigured: driveConnected, oauthReady: oauthReady() };
}

function onlyFields(input: unknown, allowed: string[]): boolean {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => allowed.includes(key));
}

/** Stream a raw request body (e.g. a recording upload) to disk. */
async function streamReqToFile(req: http.IncomingMessage, filePath: string): Promise<void> {
  const temp = `${filePath}.partial`;
  try {
    await pipeline(req,fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
    await fs.promises.rename(temp,filePath);
  } catch (e) {
    await fs.promises.rm(temp,{force:true}); throw e;
  }
}

/** Best-effort export of a saved recording to Google Drive (if configured). */
async function exportRecordingToDrive(id: string, filePath: string, fileName: string): Promise<void> {
  const refresh = readRefreshToken();
  const { driveFolderId } = store.data.admin;
  let res;
  if (refresh) {
    res = await uploadWithRefreshToken(filePath, fileName, refresh, config.driveClientId, config.driveClientSecret);
  } else if (config.driveServiceAccount && driveFolderId) {
    res = await uploadToDrive(filePath, fileName, driveFolderId, config.driveServiceAccount);
  }
  if (!res) return;
  if (res.ok && res.fileId) {
    const rec = store.data.recordings[id];
    if (rec) {
      rec.driveId = res.fileId;
      store.save();
    }
    logger.info('[recording] exported to Google Drive');
  } else {
    logger.warn('[recording] Google Drive export failed');
  }
}

function parseDomains(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return;
  const domains: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') return;
    const name = item.trim().toLowerCase();
    if (!allowedDomain(name)) return;
    domains.push(name);
  }
  return domains;
}

function parseSender(input: unknown = ''): string | undefined {
  if (typeof input !== 'string') return;
  const from = input.trim() ? input : config.fromEmail;
  return sender(from) ? from.trim() : undefined;
}

/**
 * HTTP REST API for admin setup, OTP auth, room/invite management.
 * Returns true when the request was handled.
 */
export async function handleApi(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  sfu: SfuManager,
): Promise<boolean> {
  res.setHeader('Cache-Control', 'no-store');
  if (req.url === '/mcp' || req.url?.startsWith('/mcp?')) {
    await handleMcp(req, res, sfu);
    return true;
  }
  if (req.url === '/api/setup-mail') return sendJson(res, 410, { error: 'gone' });
  if (req.method !== 'GET' && (!sameOrigin(req) || req.headers['x-openroom'] !== '1')) {
    return sendJson(res, 403, { error: 'csrf' });
  }
  const url = new URL(req.url || '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';
  if (path.startsWith('/api/auth/oidc/')) return handleOidc(req, res, url);

  if (path === '/api/admin/keys' || path.startsWith('/api/admin/keys/')) {
    await handleKeys(req, res);
    return true;
  }
  if (path === '/api/admin/mail' || path === '/api/admin/mail/test') {
    await mailSettings(req, res);
    return true;
  }

  // --- Admin ------------------------------------------------------------
  if (method === 'GET' && path === '/api/admin/status') {
    const mail = mailStatus();
    return sendJson(res, 200, {
      configured: store.data.admin.configured,
      oidc: !!oidcSettings(),
      setupOpen: setupOpen(),
      hasPassword: !!store.data.admin.passwordHash,
      otp: mail.emailProvider !== 'none' || config.logOtp,
      ...mail,
    });
  }

  if (method === 'POST' && path === '/api/admin/setup') {
    if (store.data.admin.configured) return sendJson(res, 403, { error: 'already-configured' });
    const b = await body(req);
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    if (!setupOpen()) return sendJson(res, 403, { error: 'setup-closed' });
    if (!onlyFields(b, ['adminEmail', 'name', 'password', 'allowedDomains', 'fromEmail'])) {
      return sendJson(res, 400, { error: 'unsupported-config-field' });
    }
    const email = typeof b.adminEmail === 'string' ? b.adminEmail.trim().toLowerCase() : '';
    if (!mailbox(email)) return sendJson(res, 400, { error: 'invalid-admin-email' });
    const domains = b.allowedDomains === undefined ? [] : parseDomains(b.allowedDomains);
    if (!domains) return sendJson(res, 400, { error: 'invalid-allowed-domains' });
    if (b.allowedDomains !== undefined && !domains.length) return sendJson(res, 400, { error: 'missing-allowed-domains' });
    const fromEmail = b.fromEmail === undefined && mailStatus().emailProvider === 'none' ? '' : parseSender(b.fromEmail);
    if (fromEmail === undefined) return sendJson(res, 400, { error: 'invalid-from-email' });

    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) return sendJson(res, 400, { error: 'invalid-name' });
    if (!strongPassword(b.password)) return sendJson(res, 400, { error: 'weak-password' });
    const passwordHash = await passwordWork(() => hashPassword(b.password));
    if (!passwordHash) return sendJson(res, 429, { error: 'rate-limited' });
    if (!setupOpen()) return sendJson(res, 403, { error: 'setup-closed' });
    store.commitAdmin({ configured: true, email, name, passwordHash, allowedDomains: domains,
      fromEmail, setupAt: Date.now(), driveFolderId: '' });
    setSessionCookie(res, issueSession(email, 'admin'));
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && path === '/api/auth/password') {
    const b = await body(req);
    const admin = store.data.admin;
    if (!onlyFields(b, ['email', 'password']) || typeof b.email !== 'string' || typeof b.password !== 'string' ||
        b.password.length > 256 || !admin.configured || !admin.passwordHash) {
      return sendJson(res, 401, { error: 'invalid-login' });
    }
    const hash = admin.passwordHash;
    const verified = await passwordWork(() => verifyPassword(b.password, hash));
    if (verified === undefined) return sendJson(res, 429, { error: 'rate-limited' });
    if (!verified || b.email.trim().toLowerCase() !== admin.email || store.data.admin.passwordHash !== hash) {
      return sendJson(res, 401, { error: 'invalid-login' });
    }
    revokeSession(sessionCookie(req));
    setSessionCookie(res, issueSession(admin.email, 'admin'));
    return sendJson(res, 200, { ok: true });
  }

  // Legacy instances enroll once from a verified OTP/OIDC admin session, never via claim.
  if (method === 'POST' && path === '/api/admin/password') {
    const session = validateSession(sessionCookie(req));
    if (!session || session.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (store.data.admin.passwordHash) return sendJson(res, 409, { error: 'already-configured' });
    if (!onlyFields(b, ['password']) || !strongPassword(b.password)) return sendJson(res, 400, { error: 'weak-password' });
    const passwordHash = await passwordWork(() => hashPassword(b.password));
    if (!passwordHash) return sendJson(res, 429, { error: 'rate-limited' });
    if (validateSession(sessionCookie(req)) !== session) return sendJson(res, 401, { error: 'unauthorized' });
    if (store.data.admin.passwordHash) return sendJson(res, 409, { error: 'already-configured' });
    store.commitAdmin({ ...store.data.admin, passwordHash });
    return sendJson(res, 200, { ok: true });
  }

  // --- Auth -------------------------------------------------------------
  if (method === 'POST' && path === '/api/auth/request-otp') {
    const b = await body(req);
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!email) return sendJson(res, 400, { error: 'missing-email' });
    const r = await requestOtp(email);
    if (!r.ok) return sendJson(res, 400, { error: r.error });
    return sendJson(res, 200, { ok: true, ...(r.debugCode ? { debugCode: r.debugCode } : {}) });
  }

  if (method === 'POST' && path === '/api/auth/verify-otp') {
    const b = await body(req);
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    const email = String(b.email ?? '').trim().toLowerCase();
    const code = String(b.code ?? '').trim();
    const r = verifyOtp(email, code);
    if (!r.ok) return sendJson(res, 401, { error: r.error });
    revokeSession(sessionCookie(req));
    setSessionCookie(res, r.token);
    return sendJson(res, 200, { ok: true, role: r.role, email });
  }

  if (method === 'GET' && path === '/api/auth/me') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, { email: s.email, role: s.role });
  }

  if (method === 'POST' && (path === '/api/auth/logout' || path === '/api/auth/logout-all')) {
    const all = path === '/api/auth/logout-all';
    const token = sessionCookie(req);
    if (all && !validateSession(token)) return sendJson(res, 401, { error: 'unauthorized' });
    revokeSession(token, all);
    setSessionCookie(res);
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && path === '/api/schedule') {
    const result = publicSchedule(url.searchParams);
    return result ? sendJson(res, 200, result) : sendJson(res, 400, { error: 'invalid-range' });
  }

  // --- Rooms (auth required) -------------------------------------------
  if (method === 'POST' && path === '/api/rooms') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid-input' });
    if (b.name !== undefined && typeof b.name !== 'string') return sendJson(res, 400, { error: 'invalid-room-name' });
    const rawName = b.name || 'Room';
    const { scheduledAt } = b;
    let fields;
    try {
      fields = scheduleFields(b, rawName, scheduledAt, s.role === 'admin');
    } catch (error) {
      if (!(error instanceof ScheduleError)) throw error;
      return sendJson(res, error.status, { error: error.message });
    }
    const name = rawName.trim();
    if (b?.waitingRoom !== undefined && typeof b.waitingRoom !== 'boolean') {
      return sendJson(res, 400, { error: 'invalid-waiting-room' });
    }
    const inviteExpiresAt = expiry(b?.inviteExpiresAt, scheduledAt);
    if (!inviteExpiresAt || (scheduledAt !== undefined && scheduledAt >= inviteExpiresAt)) {
      return sendJson(res, 400, { error: 'invalid-expiry' });
    }
    const e2ee = b?.e2ee;
    if (e2ee !== undefined && (typeof e2ee !== 'string' || !/^[0-9a-f]{64}$/.test(e2ee))) {
      return sendJson(res, 400, { error: 'invalid-e2ee' });
    }
    const sendRoom = (roomId: string, inviteCode: string) => sendJson(res, 200, {
      ok: true,
      roomId,
      inviteCode,
      inviteExpiresAt: store.data.rooms[inviteCode].inviteExpiresAt,
      waitingRoom: store.data.rooms[inviteCode].waitingRoom,
      name,
      scheduledAt,
      e2ee,
      ...fields,
      inviteUrl: `/?invite=${inviteCode}`,
    });
    if (e2ee !== undefined) {
      const existing = Object.values(store.data.rooms).find((r) => r.e2ee === e2ee);
      if (existing) {
        // A lost response can be retried, but a public commitment is not authorization.
        if (existing.hostEmail !== s.email || existing.name !== name ||
            activeInvite(existing.inviteCode) !== existing || !!existing.waitingRoom !== (b?.waitingRoom === true) ||
            (b?.inviteExpiresAt !== undefined && existing.inviteExpiresAt !== inviteExpiresAt) ||
            (existing.description ?? '') !== fields.description || existing.scheduledAt !== scheduledAt ||
            (existing.audience ?? '') !== fields.audience || (existing.important ?? false) !== fields.important ||
            (existing.publicSchedule ?? false) !== fields.publicSchedule ||
            (existing.durationMinutes ?? 60) !== fields.durationMinutes) {
          return sendJson(res, 409, { error: 'e2ee-conflict' });
        }
        const meeting = store.data.meetings[existing.roomId];
        if (!meeting || meeting.roomId !== existing.roomId || meeting.inviteCode !== existing.inviteCode ||
            meeting.hostEmail !== s.email || meeting.roomName !== name || meeting.closedAt !== null) {
          return sendJson(res, 409, { error: 'e2ee-conflict' });
        }
        return sendRoom(existing.roomId, existing.inviteCode);
      }
    }
    const inviteCode = freshCode();
    const roomId = generateRoomId();
    if (store.data.rooms[inviteCode] || store.data.meetings[roomId]) {
      return sendJson(res, 409, { error: 'room-conflict' });
    }
    store.data.rooms[inviteCode] = {
      e2ee,
      roomId,
      inviteCode,
      inviteExpiresAt,
      waitingRoom: b?.waitingRoom === true,
      hostEmail: s.email,
      name,
      createdAt: Date.now(),
      ...(scheduledAt !== undefined ? { scheduledAt } : {}),
      ...fields,
    };
    // createMeeting saves both records in the same atomic store replacement.
    try {
      createMeeting(roomId, inviteCode, name, s.email);
    } catch (error) {
      delete store.data.rooms[inviteCode];
      delete store.data.meetings[roomId];
      throw error;
    }
    logger.info(`[room] ${s.email} created room ${roomId}${scheduledAt ? ` scheduledAt=${scheduledAt}` : ''}`);
    return sendRoom(roomId, inviteCode);
  }

  if (method === 'GET' && path === '/api/rooms') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const rooms = Object.values(store.data.rooms)
      .filter((r) => s.role === 'admin' || r.hostEmail === s.email)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        ...r,
        clock: store.data.meetings[r.roomId] ? status(r.roomId) : null,
        inviteUrl: `/?invite=${r.inviteCode}`,
        peers: sfu.getRoom(r.roomId)?.peerCount ?? 0,
      }));
    return sendJson(res, 200, { rooms });
  }

  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/schedule')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/schedule'.length);
    try {
      const changes = editSchedule(roomId, b, sfu);
      return sendJson(res, 200, { ok: true, ...changes });
    } catch (error) {
      if (!(error instanceof ScheduleError)) throw error;
      return sendJson(res, error.status, { error: error.message });
    }
  }

  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/access')) {
    const b = await body(req);
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/access'.length);
    const room = Object.values(store.data.rooms).find(r => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && room.hostEmail !== s.email) return sendJson(res, 403, { error: 'forbidden' });
    if (b?.inviteCode !== room.inviteCode) return sendJson(res, 409, { error: 'stale-invite' });
    const next = { ...room };
    if (b.action === 'revoke') {
      next.inviteRevoked = true;
    } else if (b.action === 'rotate') {
      const end = expiry(b.inviteExpiresAt, room.scheduledAt);
      if (!end) return sendJson(res, 400, { error: 'invalid-expiry' });
      if (b.waitingRoom !== undefined) {
        if (typeof b.waitingRoom !== 'boolean') return sendJson(res, 400, { error: 'invalid-waiting-room' });
        next.waitingRoom = b.waitingRoom;
      }
      next.inviteCode = freshCode();
      next.inviteExpiresAt = end;
      next.inviteRevoked = false;
    } else return sendJson(res, 400, { error: 'invalid-action' });
    replaceInvite(room, next);
    return sendJson(res, 200, { ok: true, ...next });
  }

  if (method === 'DELETE' && path.startsWith('/api/rooms/')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && rec.hostEmail !== s.email) return sendJson(res, 403, { error: 'forbidden' });
    delete store.data.rooms[rec.inviteCode];
    store.save();
    inviteEvents.emit('changed', roomId);
    sfu.getRoom(roomId)?.close();
    closeMeeting(roomId);
    logger.info(`[room] ${s.email} closed room ${roomId}`);
    return sendJson(res, 200, { ok: true });
  }

  // --- Invite by email ---------------------------------------------------
  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/invite')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/invite'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && rec.hostEmail !== s.email) return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    if (activeInvite(rec.inviteCode) !== rec) return sendJson(res, 409, { error: 'invalid-invite' });
    const emails = (Array.isArray(b.emails) ? b.emails : [])
      .map((e: unknown) => String(e).trim().toLowerCase())
      .filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    if (emails.length === 0) return sendJson(res, 400, { error: 'missing-emails' });
    if (emails.length > 100) return sendJson(res, 400, { error: 'too-many-emails' });
    const inviteUrl = String(b.inviteUrl ?? '').trim() || `/?invite=${rec.inviteCode}`;
    const sent = await sendInviteEmail(emails, rec.name, rec.inviteCode, inviteUrl);
    if (!sent.ok) return sendJson(res, 502, { error: 'email-send-failed', detail: sent.error });
    logger.info(`[room] ${s.email} emailed ${emails.length} invite(s) for room ${roomId}`);
    return sendJson(res, 200, { ok: true, sent: emails.length });
  }

  // --- Invites (public) --------------------------------------------------
  if (method === 'GET' && path.startsWith('/api/invites/')) {
    const code = path.slice('/api/invites/'.length).toUpperCase();
    res.setHeader('cache-control', 'no-store');
    const rec = activeInvite(code);
    if (!allowInvite(req, !!rec)) return sendJson(res, 429, { error: 'rate-limited' });
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (rec.waitingRoom) {
      const session = validateSession(sessionCookie(req));
      if (!session || (session.role !== 'admin' && session.email !== rec.hostEmail)) {
        return sendJson(res, 200, { valid: true, waitingRoom: true, e2ee: rec.e2ee });
      }
    }
    return sendJson(res, 200, { valid: true, roomId: rec.roomId, name: rec.name, e2ee: rec.e2ee });
  }

  // --- Admin config (admin only) -----------------------------------------
  if (method === 'GET' && path === '/api/admin/config') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, adminStatus());
  }

  if (method === 'PUT' && path === '/api/admin/config') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    if (!onlyFields(b, ['allowedDomains', 'fromEmail', 'driveFolderId'])) {
      return sendJson(res, 400, { error: 'unsupported-config-field' });
    }
    const admin = { ...store.data.admin };
    if (b.allowedDomains !== undefined) {
      const domains = parseDomains(b.allowedDomains);
      if (!domains) return sendJson(res, 400, { error: 'invalid-allowed-domains' });
      admin.allowedDomains = domains;
    }
    if (b.fromEmail !== undefined) {
      const fromEmail = parseSender(b.fromEmail);
      if (!fromEmail) return sendJson(res, 400, { error: 'invalid-from-email' });
      admin.fromEmail = fromEmail;
    }
    if (b.driveFolderId !== undefined) admin.driveFolderId = String(b.driveFolderId).trim();
    store.commitAdmin(admin);
    return sendJson(res, 200, { ok: true, ...adminStatus() });
  }

  if (method === 'GET' && path === '/api/admin/stats') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    let liveRooms = 0;
    let livePeers = 0;
    for (const room of sfu.listRooms()) {
      if (room.peerCount > 0) liveRooms++;
      livePeers += room.peerCount;
    }
    return sendJson(res, 200, {
      totalRooms: Object.keys(store.data.rooms).length,
      liveRooms,
      livePeers,
      workers: sfu.workers.length,
      maxPeersPerRoom: config.maxPeersPerRoom,
    });
  }

  if (method === 'GET' && path === '/api/admin/drive/oauth-url') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!oauthReady()) return sendJson(res, 400, { error: 'drive-not-configured' });
    const redirectUri = url.searchParams.get('redirectUri') ?? '';
    if (!redirectUri) return sendJson(res, 400, { error: 'redirect-uri-missing' });
    const state = generateRoomId() + generateRoomId();
    driveGeneration++;
    pendingDriveOauth = { state, redirectUri, active: s.active, expiresAt: Date.now() + 600_000 };
    return sendJson(res, 200, { url: buildOAuthUrl(config.driveClientId, redirectUri, state) });
  }

  if (method === 'DELETE' && path === '/api/admin/drive/oauth') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    driveGeneration++;
    pendingDriveOauth = undefined;
    disconnectDrive();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && path === '/api/drive/oauth-callback') {
    const code = url.searchParams.get('code');
    const pending = pendingDriveOauth;
    if (pending && pending.state === url.searchParams.get('state')) {
      pendingDriveOauth = undefined;
      const generation = driveGeneration;
      if (code && oauthReady() && pending.active() && Date.now() < pending.expiresAt) {
        const r = await exchangeCodeForToken(code, config.driveClientId, config.driveClientSecret, pending.redirectUri);
        if (r.ok && r.refreshToken && generation === driveGeneration && pending.active() && Date.now() < pending.expiresAt) {
          try {
            saveRefreshToken(r.refreshToken);
            return redirectTo(res, '/admin?drive=ok');
          } catch {
            logger.warn('[drive] could not save OAuth authorization');
          }
        }
      }
    }
    return redirectTo(res, '/admin?drive=error');
  }

  if (path === '/api/admin/privacy') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    res.setHeader('cache-control', 'no-store');
    if (method === 'GET') return sendJson(res, 200, { retentionDays: store.data.retentionDays, downloads: store.data.downloads });
    if (method === 'DELETE') {
      store.retain(store.data.retentionDays, true);
      return sendJson(res, 200, { ok: true });
    }
    if (method === 'PUT') {
      const days = (await body(req))?.retentionDays;
      if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
      if (!Number.isInteger(days) || days < 0 || days > 3650) {
        return sendJson(res, 400, { error: 'invalid-retention' });
      }
      store.retain(days);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- Session history & analytics (admin) -------------------------------
  if (method === 'GET' && path === '/api/admin/sessions') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const meetings = Object.values(store.data.meetings)
      .filter(m => !m.historyCleared)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((m) => ({
        roomId: m.roomId, roomName: m.roomName, hostEmail: m.hostEmail, createdAt: m.createdAt,
        closedAt: m.closedAt, joins: m.joins, peakPeers: m.peakPeers,
        clock: m.clock ? reportClock(m.roomId) : null,
        durationMin: m.clock ? Math.round(reportClock(m.roomId).elapsed / 60000) : null,
      }));
    return sendJson(res, 200, { meetings });
  }

  if (method === 'GET' && path === '/api/admin/analytics') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 14, 1), 90);
    const meetings = Object.values(store.data.meetings).filter(m => !m.historyCleared);
    let totalJoins = 0;
    let totalMinutes = 0;
    for (const m of meetings) {
      totalJoins += m.joins;
      if (m.clock) totalMinutes += Math.round(reportClock(m.roomId).elapsed / 60000);
    }
    const daily = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = days - 1; i >= 0; i--) {
      const dayStart = today.getTime() - i * 86_400_000;
      const dayEnd = dayStart + 86_400_000;
      const inDay = meetings.filter((m) => m.createdAt >= dayStart && m.createdAt < dayEnd);
      const joins = inDay.reduce((a, m) => a + m.joins, 0);
      const peak = inDay.reduce((a, m) => Math.max(a, m.peakPeers), 0);
      const d = new Date(dayStart);
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      daily.push({ date, sessions: inDay.length, joins, peak });
    }
    return sendJson(res, 200, { totalSessions: meetings.length, totalJoins, totalMinutes, daily });
  }

  // --- Recordings --------------------------------------------------------
  if (method === 'POST' && path === '/api/recordings') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const id = generateRoomId();
    const fileName = String(url.searchParams.get('filename') ?? `recording-${Date.now()}.webm`).replace(/[^\w.\-]/g, '_');
    const roomName = String(url.searchParams.get('room') ?? 'Recording').slice(0, 120);
    const dir = config.recordingsDir;
    fs.mkdirSync(dir, { recursive: true });
    const filePath = nodePath.join(dir, `${id}.webm`);
    const disk=await fs.promises.statfs(dir);
    if (disk.bavail * disk.bsize < 512 * 1024 * 1024) return sendJson(res,507,{error:'disk-low'});
    await streamReqToFile(req, filePath);
    if (validateSession(sessionCookie(req)) !== s) {
      await fs.promises.rm(filePath, { force: true });
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    const size = fs.statSync(filePath).size;
    store.data.recordings[id] = { id, roomName, fileName, size, uploadedAt: Date.now() };
    store.save();
    logger.info(`[recording] ${s.email} uploaded ${fileName} (${size} bytes)`);
    void exportRecordingToDrive(id, filePath, fileName).catch(() => logger.warn('[recording] Drive export unavailable'));
    return sendJson(res, 200, { ok: true, id, size });
  }

  if (method === 'GET' && path === '/api/recordings') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const recordings = Object.values(store.data.recordings).sort((a, b) => b.uploadedAt - a.uploadedAt);
    return sendJson(res, 200, { recordings });
  }

  if (method === 'GET' && path.startsWith('/api/recordings/')) {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const id = path.slice('/api/recordings/'.length);
    const rec = store.data.recordings[id];
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    const filePath = nodePath.join(config.recordingsDir, `${id}.webm`);
    if (!fs.existsSync(filePath)) return sendJson(res, 404, { error: 'not-found' });
    const size = fs.statSync(filePath).size;
    // Commit the authorized request before sending any bytes. This cannot
    // attest that the browser finished saving the file.
    store.data.downloads.push({ ts: Date.now(), email: s.email, recordingId: id });
    try { store.save(); }
    catch (err) { store.data.downloads.pop(); throw err; }
    res.writeHead(200, {
      'cache-control': 'no-store',
      'content-type': 'video/webm',
      'content-disposition': `attachment; filename="${rec.fileName}"`,
      'content-length': size,
    });
    void pipeline(fs.createReadStream(filePath), res).catch(() => res.destroy());
    return true;
  }

  if (method === 'DELETE' && path.startsWith('/api/recordings/')) {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const id = path.slice('/api/recordings/'.length);
    const rec = store.data.recordings[id];
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    const filePath = nodePath.join(config.recordingsDir, `${id}.webm`);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    delete store.data.recordings[id];
    store.save();
    logger.info(`[recording] ${s.email} deleted recording ${id}`);
    return sendJson(res, 200, { ok: true });
  }

  return false;
}