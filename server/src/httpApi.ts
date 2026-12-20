import fs from 'node:fs';
import { sameOrigin, sessionCookie, setSessionCookie } from './browserSession.js';
import {pipeline} from 'node:stream/promises';
import nodePath from 'node:path';
import type http from 'node:http';
import type { SfuManager } from './sfu/SfuManager.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { allowInvite } from './joinLimit.js';
import { activeInvite, expiry, freshCode, inviteEvents, replaceInvite } from './invites.js';
import { store } from './store.js';
import { closeMeeting, createMeeting, status } from './sessions.js';
import { buildOAuthUrl, exchangeCodeForToken, uploadToDrive, uploadWithRefreshToken } from './drive.js';
import {
  generateRoomId,
  requestOtp,
  revokeSession,
  sendEmail,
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
  res.writeHead(302, { location: loc });
  res.end();
  return true;
}

/** In-memory map of in-flight Google OAuth flows (state → redirect URI). */
const pendingDriveOauth = new Map<string, { redirectUri: string; at: number }>();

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
  const admin = store.data.admin;
  let res: { ok: boolean; fileId?: string; error?: string } | null = null;
  if (admin.driveRefreshToken && admin.driveClientId && admin.driveClientSecret) {
    res = await uploadWithRefreshToken(filePath, fileName, admin.driveRefreshToken, admin.driveClientId, admin.driveClientSecret);
  } else if (admin.driveServiceAccount && admin.driveFolderId) {
    res = await uploadToDrive(filePath, fileName, admin.driveFolderId, admin.driveServiceAccount);
  }
  if (!res) return;
  if (res.ok && res.fileId) {
    const rec = store.data.recordings[id];
    if (rec) {
      rec.driveId = res.fileId;
      store.save();
    }
    logger.info(`[recording] ${id} exported to Google Drive (${res.fileId})`);
  } else {
    logger.warn(`[recording] Google Drive export failed: ${res.error}`);
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  if (req.method !== 'GET' && (!sameOrigin(req) || req.headers['x-openroom'] !== '1')) {
    return sendJson(res, 403, { error: 'csrf' });
  }
  const url = new URL(req.url || '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';

  // --- Admin ------------------------------------------------------------
  if (method === 'GET' && path === '/api/admin/status') {
    return sendJson(res, 200, {
      configured: store.data.admin.configured,
      allowedDomains: store.data.admin.allowedDomains,
      fromEmail: store.data.admin.fromEmail,
      resendConfigured: !!(config.resendApiKey || store.data.admin.resendApiKey),
    });
  }

  if (method === 'POST' && path === '/api/admin/setup') {
    if (store.data.admin.configured) return sendJson(res, 403, { error: 'already-configured' });
    const b = await body(req);
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    const email = String(b.adminEmail ?? '').trim().toLowerCase();
    const domains = Array.isArray(b.allowedDomains)
      ? b.allowedDomains.map((d: unknown) => String(d).trim().toLowerCase()).filter(Boolean)
      : [];
    if (!EMAIL_RE.test(email)) return sendJson(res, 400, { error: 'invalid-admin-email' });
    if (domains.length === 0) return sendJson(res, 400, { error: 'missing-allowed-domains' });

    store.data.admin = {
      configured: true,
      email,
      allowedDomains: domains,
      resendApiKey: String(b.resendApiKey ?? '').trim(),
      fromEmail: String(b.fromEmail ?? '').trim() || config.fromEmail,
      setupAt: Date.now(),
      driveServiceAccount: '',
      driveFolderId: '',
      driveClientId: '',
      driveClientSecret: '',
      driveRefreshToken: '',
    };
    store.save();
    logger.info(`[admin] setup complete: admin=${email} domains=${domains.join(',')}`);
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

  // --- Rooms (auth required) -------------------------------------------
  if (method === 'POST' && path === '/api/rooms') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    const name = String(b?.name ?? '').trim().slice(0, 120) || 'Room';
    const description = String(b?.description ?? '').trim().slice(0, 500);
    const scheduledAt = typeof b?.scheduledAt === 'number' && b.scheduledAt > 0 ? b.scheduledAt : undefined;
    if (b?.waitingRoom !== undefined && typeof b.waitingRoom !== 'boolean') {
      return sendJson(res, 400, { error: 'invalid-waiting-room' });
    }
    const inviteExpiresAt = expiry(b?.inviteExpiresAt, scheduledAt);
    if (!inviteExpiresAt) return sendJson(res, 400, { error: 'invalid-expiry' });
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
      description,
      inviteUrl: `/?invite=${inviteCode}`,
    });
    if (e2ee !== undefined) {
      const existing = Object.values(store.data.rooms).find((r) => r.e2ee === e2ee);
      if (existing) {
        // A lost response can be retried, but a public commitment is not authorization.
        if (existing.hostEmail !== s.email || existing.name !== name ||
            activeInvite(existing.inviteCode) !== existing || !!existing.waitingRoom !== (b?.waitingRoom === true) ||
            (b?.inviteExpiresAt !== undefined && existing.inviteExpiresAt !== inviteExpiresAt) ||
            (existing.description ?? '') !== description || existing.scheduledAt !== scheduledAt) {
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
      ...(description ? { description } : {}),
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
    return sendJson(res, 200, {
      email: store.data.admin.email,
      allowedDomains: store.data.admin.allowedDomains,
      fromEmail: store.data.admin.fromEmail,
      resendConfigured: !!(config.resendApiKey || store.data.admin.resendApiKey),
      driveConfigured: !!(store.data.admin.driveRefreshToken || (store.data.admin.driveServiceAccount && store.data.admin.driveFolderId)),
      driveConnected: !!(store.data.admin.driveRefreshToken || (store.data.admin.driveServiceAccount && store.data.admin.driveFolderId)),
      driveMode: store.data.admin.driveRefreshToken
        ? 'oauth'
        : store.data.admin.driveServiceAccount && store.data.admin.driveFolderId
          ? 'service-account'
          : 'none',
      driveFolderId: store.data.admin.driveFolderId,
      driveClientId: store.data.admin.driveClientId,
    });
  }

  if (method === 'PUT' && path === '/api/admin/config') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    const admin = store.data.admin;
    if (b.allowedDomains !== undefined) {
      const domains = (Array.isArray(b.allowedDomains) ? b.allowedDomains : [])
        .map((d: unknown) => String(d).trim().toLowerCase())
        .filter(Boolean);
      if (domains.length === 0) return sendJson(res, 400, { error: 'missing-allowed-domains' });
      admin.allowedDomains = domains;
    }
    if (b.fromEmail !== undefined) admin.fromEmail = String(b.fromEmail).trim() || config.fromEmail;
    if (b.resendApiKey !== undefined) admin.resendApiKey = String(b.resendApiKey).trim();
    if (b.driveServiceAccount !== undefined) admin.driveServiceAccount = String(b.driveServiceAccount).trim();
    if (b.driveFolderId !== undefined) admin.driveFolderId = String(b.driveFolderId).trim();
    if (b.driveClientId !== undefined) admin.driveClientId = String(b.driveClientId).trim();
    if (b.driveClientSecret !== undefined) admin.driveClientSecret = String(b.driveClientSecret).trim();
    if (b.driveRefreshToken !== undefined) admin.driveRefreshToken = String(b.driveRefreshToken).trim();
    store.save();
    logger.info(`[admin] config updated by ${s.email}`);
    return sendJson(res, 200, {
      ok: true,
      email: admin.email,
      allowedDomains: admin.allowedDomains,
      fromEmail: admin.fromEmail,
      resendConfigured: !!(config.resendApiKey || admin.resendApiKey),
      driveConnected: !!(admin.driveRefreshToken || (admin.driveServiceAccount && admin.driveFolderId)),
      driveMode: admin.driveRefreshToken
        ? 'oauth'
        : admin.driveServiceAccount && admin.driveFolderId
          ? 'service-account'
          : 'none',
      driveFolderId: admin.driveFolderId,
      driveClientId: admin.driveClientId,
    });
  }

  if (method === 'POST' && path === '/api/admin/test-email') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const sent = await sendEmail(
      [store.data.admin.email],
      'OpenRoom email test',
      '<p>Email đang hoạt động bình thường. / Email delivery is working.</p>',
    );
    if (!sent.ok) return sendJson(res, 502, { error: 'email-send-failed', detail: sent.error });
    return sendJson(res, 200, { ok: true });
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
    const clientId = store.data.admin.driveClientId;
    if (!clientId) return sendJson(res, 400, { error: 'drive-client-id-missing' });
    const redirectUri = String(url.searchParams.get('redirectUri') ?? '');
    if (!redirectUri) return sendJson(res, 400, { error: 'redirect-uri-missing' });
    const state = generateRoomId();
    pendingDriveOauth.set(state, { redirectUri, at: Date.now() });
    return sendJson(res, 200, { url: buildOAuthUrl(clientId, redirectUri, state) });
  }

  if (method === 'GET' && path === '/api/drive/oauth-callback') {
    const code = url.searchParams.get('code') ?? '';
    const state = url.searchParams.get('state') ?? '';
    const pending = pendingDriveOauth.get(state);
    pendingDriveOauth.delete(state);
    const redirectUri = pending?.redirectUri ?? '';
    const clientId = store.data.admin.driveClientId;
    const clientSecret = store.data.admin.driveClientSecret;
    if (code && clientId && clientSecret && redirectUri) {
      const r = await exchangeCodeForToken(code, clientId, clientSecret, redirectUri);
      if (r.ok && r.refreshToken) {
        store.data.admin.driveRefreshToken = r.refreshToken;
        store.save();
        logger.info('[drive] OAuth connected');
        return redirectTo(res, '/admin?drive=ok');
      }
    }
    return redirectTo(res, '/admin?drive=error');
  }

  // --- Session history & analytics (admin) -------------------------------
  if (method === 'GET' && path === '/api/admin/sessions') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const meetings = Object.values(store.data.meetings)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((m) => ({
        roomId: m.roomId, roomName: m.roomName, hostEmail: m.hostEmail, createdAt: m.createdAt,
        closedAt: m.closedAt, joins: m.joins, peakPeers: m.peakPeers,
        clock: m.clock ? status(m.roomId) : null,
        durationMin: m.clock ? Math.round(status(m.roomId).elapsed / 60000) : null,
      }));
    return sendJson(res, 200, { meetings });
  }

  if (method === 'GET' && path === '/api/admin/analytics') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 14, 1), 90);
    const meetings = Object.values(store.data.meetings);
    let totalJoins = 0;
    let totalMinutes = 0;
    for (const m of meetings) {
      totalJoins += m.joins;
      if (m.clock) totalMinutes += Math.round(status(m.roomId).elapsed / 60000);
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
    void exportRecordingToDrive(id, filePath, fileName);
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
    res.writeHead(200, {
      'content-type': 'video/webm',
      'content-disposition': `attachment; filename="${rec.fileName}"`,
      'content-length': fs.statSync(filePath).size,
    });
    fs.createReadStream(filePath).pipe(res);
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