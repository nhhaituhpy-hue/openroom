import type http from 'node:http';
import type { SfuManager } from './sfu/SfuManager.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { store } from './store.js';
import {
  generateInviteCode,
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
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
    'access-control-allow-headers': 'authorization,content-type',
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

function bearer(req: http.IncomingMessage): string | undefined {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7);
  return undefined;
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
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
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
    return sendJson(res, 200, { ok: true, token: r.token, role: r.role, email });
  }

  if (method === 'GET' && path === '/api/auth/me') {
    const s = validateSession(bearer(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, { email: s.email, role: s.role });
  }

  if (method === 'POST' && path === '/api/auth/logout') {
    revokeSession(bearer(req));
    return sendJson(res, 200, { ok: true });
  }

  // --- Rooms (auth required) -------------------------------------------
  if (method === 'POST' && path === '/api/rooms') {
    const s = validateSession(bearer(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    const name = String(b?.name ?? '').trim().slice(0, 120) || 'Room';
    const inviteCode = generateInviteCode();
    const roomId = generateRoomId();
    store.data.rooms[inviteCode] = {
      roomId,
      inviteCode,
      hostEmail: s.email,
      name,
      createdAt: Date.now(),
    };
    store.save();
    logger.info(`[room] ${s.email} created room ${roomId} (invite ${inviteCode})`);
    return sendJson(res, 200, {
      ok: true,
      roomId,
      inviteCode,
      name,
      inviteUrl: `/?invite=${inviteCode}`,
    });
  }

  if (method === 'GET' && path === '/api/rooms') {
    const s = validateSession(bearer(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const rooms = Object.values(store.data.rooms)
      .filter((r) => s.role === 'admin' || r.hostEmail === s.email)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        ...r,
        inviteUrl: `/?invite=${r.inviteCode}`,
        peers: sfu.getRoom(r.roomId)?.peerCount ?? 0,
      }));
    return sendJson(res, 200, { rooms });
  }

  if (method === 'DELETE' && path.startsWith('/api/rooms/')) {
    const s = validateSession(bearer(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && rec.hostEmail !== s.email) return sendJson(res, 403, { error: 'forbidden' });
    delete store.data.rooms[rec.inviteCode];
    store.save();
    sfu.getRoom(roomId)?.close();
    logger.info(`[room] ${s.email} closed room ${roomId}`);
    return sendJson(res, 200, { ok: true });
  }

  // --- Invite by email ---------------------------------------------------
  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/invite')) {
    const s = validateSession(bearer(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/invite'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && rec.hostEmail !== s.email) return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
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
    const rec = store.data.rooms[code];
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    return sendJson(res, 200, { valid: true, roomId: rec.roomId, name: rec.name });
  }

  // --- Admin config (admin only) -----------------------------------------
  if (method === 'GET' && path === '/api/admin/config') {
    const s = validateSession(bearer(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, {
      email: store.data.admin.email,
      allowedDomains: store.data.admin.allowedDomains,
      fromEmail: store.data.admin.fromEmail,
      resendConfigured: !!(config.resendApiKey || store.data.admin.resendApiKey),
    });
  }

  if (method === 'PUT' && path === '/api/admin/config') {
    const s = validateSession(bearer(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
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
    store.save();
    logger.info(`[admin] config updated by ${s.email}`);
    return sendJson(res, 200, {
      ok: true,
      email: admin.email,
      allowedDomains: admin.allowedDomains,
      fromEmail: admin.fromEmail,
      resendConfigured: !!(config.resendApiKey || admin.resendApiKey),
    });
  }

  if (method === 'POST' && path === '/api/admin/test-email') {
    const s = validateSession(bearer(req));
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
    const s = validateSession(bearer(req));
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

  return false;
}