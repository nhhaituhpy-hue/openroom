import { accountProfile, activateAccount, changePassword, currentEnabledAccount, directory, updateDirectory } from './departmentAccounts.js';
import { publicProtection, saveProtection } from './protectionSettings.js';
import { admissionStats, refreshAdmission } from './verifyGuest.js';
import { createSummaryJobs } from './summaryJobs.js';
import { extractAudio } from './summaryAudio.js';
import { processSummary } from './openaiSummary.js';
import { storageReport } from './storageReport.js';
import { HostResources, resourceReport } from './resourceMonitor.js';
import { readPolicy, savePolicy, usageReport } from './usageStats.js';
import { exportConfigBackup } from './configBackup.js';
import { readWebhook, saveWebhook, sendEvent } from './webhook.js';
import { MAX_LOGO_BYTES, readBranding, readLogo, removeBrandLogo, resetBranding, saveBrandAccent, saveBrandLogo, saveBrandName } from './branding.js';
import { applyRestore, previewRestore, undoAvailable, undoRestore } from './configRestore.js';
import { aiSettings, readAI, saveAI } from './aiSettings.js';
import { roomTranscripts } from './roomTranscript.js';
import {
  isSummaryGatewayReady,
  readSummaryGateway,
  saveSummaryGateway,
  summarizeTranscript,
  summaryGatewaySettings,
} from './summaryGateway.js';
import { driveAccessToken, recordingStatus, recordingIntent, listRecordings, saveRecording, retryRecording, sweepRecordings } from './recordingStorage.js';
import { changeRoot, FolderError, listFolders, recordingDay } from './driveFolders.js';
import { releaseLocal } from './localRelease.js';
import { auditMedia, serveDriveMedia } from './recordingMedia.js';
import { recordingMeta } from './recordingMeta.js';
import { compareContent, partIdentity, partKey, storedPart, withPartLock } from './recordingDedupe.js';
import { handleKeys } from './apiKeys.js';
import { handleMcp } from './mcp.js';
import { setupOpen, passwordWork, hashPassword, verifyPassword } from './owner.js';
import { allowedDomain, mailbox, sender, strongPassword } from './adminFields.js';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { Transform } from 'node:stream';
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
import { LegacyDriveLocked, disconnectDrive, effectiveDrive, applyDriveSettings, saveRefreshToken } from './driveVault.js';
import { store, validPolicy, type StoragePolicy } from './store.js';
import { createSeries, editSeriesOccurrence } from './agentRooms.js';
import { attendanceRows } from './attendance.js';
import { attendanceSheet } from './attendance-export.js';
import { buildIcs, icsFileName } from './calendarIcs.js';
import { runRoomTool } from './agentRooms.js';
import { deleteTemplate, listTemplates, saveTemplate } from './templates.js';
import { normalizeReminder } from './reminders.js';
import { DOC_MAX_BYTES, DOC_MAX_COUNT, checkUpload } from './documents.js';
import { newDocId, readDocBytes, saveDocBytes } from './docStore.js';
import { findGrant, grantActive, hashToken, newGrantToken, normalizeGrant } from './docGrants.js';
import { boardPdf } from './boardPdf.js';
import { boardStoreFor } from './boardRegistry.js';
import { canHost, currentRoom, transferRoom } from './roomAccess.js';
import { activeAccount } from './departmentAccounts.js';
import { editSchedule, publicSchedule, ScheduleError, scheduleFields } from './schedule.js';
import { closeMeeting, createMeeting, reportClock, status } from './sessions.js';
import { buildOAuthUrl, exchangeCodeForToken, driveIdValid } from './drive.js';
import {
  invalidateLogins,
  isEmailAllowed,
  issueSession,
  generateRoomId,
  requestOtp,
  revokeSession,
  sendInviteEmail,
  validateSession,
  verifyOtp,
} from './auth.js';

const hostResources = new HostResources();

function sendJson(res: http.ServerResponse, status: number, obj: unknown): true {
  res.writeHead(status, {
    'content-type': 'application/json',
  });
  res.end(JSON.stringify(obj));
  return true;
}

function directoryResult(res: http.ServerResponse, result: {ok?: boolean; error?: string}) {
  const { error } = result;
  const status = error === 'storage' ? 503 : error === 'stale-directory' ? 409 :
    error === 'rate-limited' ? 429 : error === 'account-disabled' || error === 'forbidden' ? 403 :
    error === 'unauthorized' || error === 'invalid-login' ? 401 : error ? 400 : 200;
  return sendJson(res, status, error ? { error } : result);
}

function aiFailure(res: http.ServerResponse, err: unknown) {
  const status = new Map([['invalid',400],['consent',400],['busy',409],['stale',409],['disabled',409],
    ['duration',400],['incomplete',409],['unavailable',404]]);
  const error = err instanceof Error && status.has(err.message) ? err.message : 'storage';
  return sendJson(res,status.get(error) ?? 503,{error});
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

// Raw upload reader with its own cap; the JSON reader stays at 1 MB. An
// oversized body is read to the end and discarded so the client still receives
// the 413 instead of a reset connection; beyond three times the cap it is cut.
function readRaw(req: http.IncomingMessage, max: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    let done = false;
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > max * 3) { done = true; resolve(null); req.destroy(); return; }
      if (size > max) { over = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(over ? null : Buffer.concat(chunks)); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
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
// Single writer: never reuse a browser snapshot across a restart or a committed change.
let driveRevision = randomUUID();
// Initializing the same default root invalidates browser snapshots, not
// siblings already waiting for that destination in the recording queue.
function driveInitialized() { driveRevision = randomUUID(); }

const summaries = createSummaryJobs({
  directory: nodePath.join(config.dataDir,'summaries'),
  records: () => Object.values(store.data.recordings),
  settings: aiSettings,
  process: (parts,kind,language,signal,progress,guard) =>
    processSummary(parts,kind,language,signal,progress,guard,readAI(),extractAudio),
});

// A failed cleanup must not lose a recording or turn a completed upload into a retry.
function pruneSummaries() {
  try { summaries.prune(); } catch { logger.warn('[summary] cleanup unavailable'); }
}

export function startRecordingWorker() {
  pruneSummaries();
  setInterval(pruneSummaries,60_000).unref();
  const sweep = () => sweepRecordings(driveInitialized).catch(() => logger.warn('[recording] storage unavailable'));
  setInterval(sweep, 30_000).unref();
  return sweep();
}

function driveChanged() {
  driveRevision = randomUUID();
  driveGeneration++;
  pendingDriveOauth = undefined;
}

function staleDrive(res: http.ServerResponse) {
  return sendJson(res, 409, { error: 'stale-drive' });
}

function mailStatus() {
  const { provider } = effectiveMail();
  return { emailProvider: provider, resendConfigured: provider === 'resend' };
}

const defaultRevision = randomUUID();
function storageStatus(driveConnected: boolean) {
  const saved = store.data.storage;
  const { mode, days }: StoragePolicy = saved?.policy ?? {mode: driveConnected ? 'both' : 'server', days: 7};
  return { storagePolicy: { mode, days }, storageRevision: saved?.revision ?? defaultRevision, driveRevision, driveConnected };
}

function adminStatus() {
  const { email, allowedDomains } = store.data.admin;
  let driveRoot: import('./driveVault.js').DriveRoot | undefined;
  let hasServiceAccount = false;
  let driveFolderId = '', driveClientId = '', driveMode = 'none', driveSource = 'locked', oauthReady = false;
  try {
    const d = effectiveDrive();
    driveRoot = d.root;
    driveSource = d.source;
    hasServiceAccount = !!d.serviceAccount;
    driveClientId = d.clientId;
    driveFolderId = d.source === 'portal' ? d.folderId : store.data.admin.driveFolderId;
    oauthReady = d.mode === 'oauth';
    if (d.refresh) driveMode = 'oauth';
    else if (d.serviceAccount && driveIdValid(driveFolderId)) driveMode = 'service-account';
  } catch (error) {
    if (error instanceof LegacyDriveLocked) driveSource = 'environment';
    driveMode = 'locked'; // Never fall back to an unexpected destination.
  }
  const driveConnected = driveMode === 'oauth' || driveMode === 'service-account';
  return { email, name: store.data.admin.name, hasPassword: !!store.data.admin.passwordHash,
    allowedDomains, fromEmail: effectiveMail().from, ...mailStatus(), driveRoot, driveFolderId, driveMode,
    ...storageStatus(driveConnected), driveConfigured: driveConnected, oauthReady, driveClientId, driveSource, hasServiceAccount };
}

function onlyFields(input: unknown, allowed: string[]): boolean {
  return !!input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => allowed.includes(key));
}

/** Stream a raw request body (e.g. a recording upload) to disk. */
async function streamReqToFile(req: http.IncomingMessage, filePath: string): Promise<string> {
  const temp = `${filePath}.partial`;
  try {
    const hash = createHash('sha256');
    const digest = new Transform({transform(chunk, _, done) { hash.update(chunk); done(null,chunk); }});
    await pipeline(req,digest,fs.createWriteStream(temp,{flags:'wx',mode:0o600}));
    await fs.promises.rename(temp,filePath);
    return hash.digest('hex');
  } catch (e) {
    await fs.promises.rm(temp,{force:true}); throw e;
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

  if (path === '/api/admin/directory') {
    const session = validateSession(sessionCookie(req));
    if (!session) return sendJson(res, 401, { error: 'unauthorized' });
    if (session.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    if (method === 'GET') return sendJson(res, 200, directory());
    if (method === 'POST') {
      const b = await body(req);
      if (!session.active()) return sendJson(res, 401, { error: 'unauthorized' });
      if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid-json' });
      return directoryResult(res, updateDirectory(b));
    }
    return sendJson(res, 405, { error: 'method-not-allowed' });
  }

  // --- Admin ------------------------------------------------------------
  if (method === 'GET' && path === '/api/admin/status') {
    const mail = mailStatus();
    return sendJson(res, 200, {
      configured: store.data.admin.configured,
      oidc: !!oidcSettings(),
      accountLogin: !!store.data.directory?.accounts.length,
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

  if (method === 'POST' && path === '/api/auth/change-password') {
    const session = validateSession(sessionCookie(req));
    if (!session) return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (!session.active()) return sendJson(res, 401, { error: 'unauthorized' });
    if (!onlyFields(b, ['currentPassword', 'password'])) return sendJson(res, 400, { error: 'invalid-password' });
    const result = await changePassword(session, b.currentPassword, b.password);
    if (result.ok) setSessionCookie(res);
    return directoryResult(res, result);
  }

  if (method === 'POST' && path === '/api/auth/activate') {
    const b = await body(req);
    if (!onlyFields(b, ['token', 'password'])) return sendJson(res, 400, { error: 'invalid-activation' });
    return directoryResult(res, await activateAccount(b.token, b.password));
  }

  if (method === 'POST' && path === '/api/auth/password') {
    const b = await body(req);
    const admin = store.data.admin;
    if (!onlyFields(b, ['email', 'password']) || typeof b.email !== 'string' || typeof b.password !== 'string' ||
        b.password.length > 256 || !admin.configured) {
      return sendJson(res, 401, { error: 'invalid-login' });
    }
    const email = b.email.trim().toLowerCase();
    const owner = email === admin.email;
    const account = store.data.directory?.accounts.find(a => a.email === email);
    const hash = owner ? admin.passwordHash : account?.passwordHash;
    // Unknown addresses perform the same bounded work but can never authenticate.
    const dummy = `scrypt-v1:${'0'.repeat(32)}:${'0'.repeat(64)}`;
    const verified = await passwordWork(() => verifyPassword(b.password, hash ?? dummy));
    if (verified === undefined) return sendJson(res, 429, { error: 'rate-limited' });
    if (!verified || !hash || (owner ? store.data.admin.passwordHash !== hash || store.data.admin.email !== email
      : !account || !currentEnabledAccount(account))) {
      return sendJson(res, 401, { error: 'invalid-login' });
    }
    revokeSession(sessionCookie(req));
    setSessionCookie(res, issueSession(email, owner ? 'admin' : 'host'));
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
    return sendJson(res, 200, { email: s.email, role: s.role, account: accountProfile(s.email) });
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
  // RP-25: book a weekly series. Admin sessions only for now, because a series
  // is created on the server's admin account like the agent room tools.
  if (method === 'POST' && path === '/api/series') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid-input' });
    try {
      return sendJson(res, 200, { ok: true, ...createSeries(b as Record<string, unknown>, sfu, true) });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error';
      return sendJson(res, message === 'invalid-input' ? 400 : 409, { error: message });
    }
  }
  // RP-26: move or cancel one occurrence of a series (admin sessions, same
  // account that booked it). Only that room is touched; a running room is
  // refused by the shared guards.
  if (method === 'POST' && path === '/api/series/edit') {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid-input' });
    try {
      return sendJson(res, 200, { ok: true, ...editSeriesOccurrence(b as Record<string, unknown>, sfu, true) });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error';
      const status = message === 'invalid-input' ? 400 : message === 'not-found' ? 404 : message === 'forbidden' ? 403 : 409;
      return sendJson(res, status, { error: message });
    }
  }
  // RP-30: room templates (admin sessions). A template keeps only ordinary
  // settings; creating a room from it never copies guests, secrets, invite
  // codes, the public flag or recordings.
  if (path === '/api/templates' || path === '/api/templates/apply' || path.startsWith('/api/templates/')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    if (method === 'GET' && path === '/api/templates') return sendJson(res, 200, { templates: listTemplates() });
    // RP-30: remove one template. The room it was saved from is untouched.
    if (method === 'DELETE' && path.startsWith('/api/templates/')) {
      const id = decodeURIComponent(path.slice('/api/templates/'.length));
      return deleteTemplate(id) ? sendJson(res, 200, { ok: true }) : sendJson(res, 404, { error: 'not-found' });
    }
    const b = await body(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid-input' });
    try {
      if (method === 'POST' && path === '/api/templates') {
        const room = Object.values(store.data.rooms).find((r) => r.roomId === String((b as any).roomId ?? ''));
        if (!room) return sendJson(res, 404, { error: 'not-found' });
        return sendJson(res, 200, { ok: true, template: saveTemplate(room, typeof (b as any).name === 'string' ? (b as any).name : undefined) });
      }
      if (method === 'POST' && path === '/api/templates/apply') {
        const made = runRoomTool('templates_create', b as Record<string, unknown>, sfu, true);
        return sendJson(res, 200, { ok: true, room: made });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'error';
      return sendJson(res, message === 'not-found' ? 404 : 400, { error: message });
    }
  }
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
    const account = s.role === 'host' ? activeAccount(s.email) : undefined;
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
        if (existing.hostEmail !== s.email || !canHost(s, existing) || existing.name !== name ||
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
      ...(account && { departmentId: account.departmentId, ownerId: account.id }),
      name,
      createdAt: Date.now(),
      ...(scheduledAt !== undefined ? { scheduledAt } : {}),
      ...fields,
    };
    // createMeeting saves both records in the same atomic store replacement.
    try {
      createMeeting(roomId, inviteCode, name, s.email, account?.id);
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
    const owners = new Map(directory().accounts.map(a => [a.id, a]));
    const rooms = Object.values(store.data.rooms)
      .filter((r) => canHost(s, r))
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((r) => ({
        ...r,
        ...(r.ownerId && {
          ownerName: owners.get(r.ownerId)?.name,
          mine: r.hostEmail === s.email,
          scheduleRevision: r.scheduleRevision ?? 0,
        }),
        clock: store.data.meetings[r.roomId] ? status(r.roomId) : null,
        inviteUrl: `/?invite=${r.inviteCode}`,
        peers: sfu.getRoom(r.roomId)?.peerCount ?? 0,
      }));
    return sendJson(res, 200, { rooms });
  }

  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/transfer')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') return sendJson(res, 403, { error: 'forbidden' });
    const input = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (!onlyFields(input, ['ownerId', 'expectedOwnerId', 'revision']) ||
        typeof input.ownerId !== 'string' || typeof input.expectedOwnerId !== 'string' || !Number.isSafeInteger(input.revision)) {
      return sendJson(res, 400, { error: 'invalid-input' });
    }
    const roomId = path.slice('/api/rooms/'.length, -'/transfer'.length);
    const failure = transferRoom(roomId, input, sfu);
    if (failure) return sendJson(res, failure.status, { error: failure.error });
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/schedule')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/schedule'.length);
    let b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (s.role !== 'admin') {
      const room = currentRoom(roomId);
      if (!room?.departmentId || room.publicSchedule !== false || !canHost(s, room)) {
        return sendJson(res, 403, { error: 'forbidden' });
      }
      if (!onlyFields(b, ['scheduledAt', 'durationMinutes', 'scheduleRevision']) || Object.keys(b).length !== 3) {
        return sendJson(res, 400, { error: 'invalid-input' });
      }
      const { name, description, audience, important, publicSchedule } = room;
      b = { ...b, name, description, audience, important, publicSchedule };
    }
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
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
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

  // RP-29: the same attendance report as an .xlsx download. Host only, and
  // only the rows of this room are written to the file.
  if (method === 'GET' && path.startsWith('/api/rooms/') && path.endsWith('/attendance.xlsx')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/attendance.xlsx'.length);
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    const meeting = store.data.meetings[roomId];
    const { fileName, buffer } = attendanceSheet(room.name, meeting?.attendance ?? [], meeting?.breaks ?? [], Date.now());
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Length': buffer.length,
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    });
    res.end(buffer);
    return true;
  }
  // RP-24: one scheduled room as an .ics file, for its host or an
  // administrator. UTC times, the room name and planned length only — no
  // invite code and no guest link in the file.
  if (method === 'GET' && path.startsWith('/api/rooms/') && path.endsWith('/calendar.ics')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/calendar.ics'.length);
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (s.role !== 'admin' && !canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    if (typeof room.scheduledAt !== 'number' || !Number.isFinite(room.scheduledAt) || !room.durationMinutes) {
      return sendJson(res, 409, { error: 'not-scheduled' });
    }
    const file = buildIcs({ roomId: room.roomId, name: room.name, scheduledAt: room.scheduledAt, durationMinutes: room.durationMinutes });
    const buffer = Buffer.from(file, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Length': buffer.length,
      'Content-Disposition': `attachment; filename="${icsFileName(room.roomId, room.scheduledAt)}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buffer);
    return true;
  }
  // RP-28: attendance of one room, host only. Rows are keyed by account or
  // connection, never by display name, and break time is excluded.
  if (method === 'GET' && path.startsWith('/api/rooms/') && path.endsWith('/attendance')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/attendance'.length);
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    const meeting = store.data.meetings[roomId];
    const rows = attendanceRows(meeting?.attendance ?? [], meeting?.breaks ?? [], Date.now());
    return sendJson(res, 200, { roomId, rows, verified: { account: rows.filter((r) => r.verified === 'account').length, connection: rows.filter((r) => r.verified === 'connection').length } });
  }
  // RP-32: e-mail reminder for a scheduled room. Opt-in, host only; a lead
  // time is required and the reminder is sent at most once per start time.
  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/reminder')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/reminder'.length);
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    const reminder = normalizeReminder(b);
    if (!reminder) return sendJson(res, 400, { error: 'invalid-input' });
    if (reminder.enabled && typeof room.scheduledAt !== 'number') return sendJson(res, 409, { error: 'not-scheduled' });
    room.reminder = reminder;
    store.save();
    return sendJson(res, 200, { ok: true, reminder, scheduledAt: room.scheduledAt ?? null });
  }
  // RP-34/35: private documents of one meeting. Upload is host-only and limited
  // by type (allowlist + magic bytes) and size; every download checks the
  // session and the host again — or a time-limited grant — and is always sent
  // as an attachment with nosniff, never rendered in the page. A room invite
  // code is never accepted as a document credential.
  if (path.startsWith('/api/rooms/') && path.includes('/documents')) {
    const rest = path.slice('/api/rooms/'.length);
    const [roomId, tail, docId, sub, grantId] = rest.split('/');
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    const meeting = room ? store.data.meetings[roomId] : undefined;
    const doc = docId ? meeting?.documents?.find((d) => d.id === docId) : undefined;
    const sendDoc = (meta: { id: string; name: string }): true | null => {
      const bytes = readDocBytes(roomId, meta.id);
      if (!bytes) return null;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': bytes.length,
        'Content-Disposition': `attachment; filename="${meta.name.replace(/[^\x20-\x7e]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'no-store',
      });
      res.end(bytes);
      return true;
    };
    // A grant token is the only way in without a session; it is looked up by
    // hash and must still be unexpired and unrevoked at this very moment.
    const grantToken = new URL(req.url ?? '/', 'http://x').searchParams.get('grant') ?? '';
    if (method === 'GET' && tail === 'documents' && docId && !sub && grantToken) {
      if (!doc) return sendJson(res, 404, { error: 'not-found' });
      const found = findGrant(doc.grants, grantToken, Date.now());
      if (!found.ok) return sendJson(res, found.reason === 'expired' ? 410 : found.reason === 'revoked' ? 403 : 404, { error: found.reason });
      const sent = sendDoc(doc);
      return sent ?? sendJson(res, 404, { error: 'not-found' });
    }
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    if (!meeting) return sendJson(res, 404, { error: 'not-found' });
    if (method === 'POST' && tail === 'documents' && !docId) {
      const name = new URL(req.url ?? '/', 'http://x').searchParams.get('name') ?? '';
      const raw = await readRaw(req, DOC_MAX_BYTES);
      if (!raw) return sendJson(res, 413, { error: 'too-large' });
      const checked = checkUpload(name, raw);
      if (!checked.ok) return sendJson(res, 400, { error: checked.error });
      const docs = (meeting.documents ??= []);
      if (docs.length >= DOC_MAX_COUNT) return sendJson(res, 409, { error: 'too-many' });
      const id = newDocId();
      saveDocBytes(roomId, id, raw);
      const meta = { id, name: checked.name, type: checked.type, size: raw.length, uploadedAt: Date.now() };
      docs.push(meta);
      store.save();
      return sendJson(res, 200, { ok: true, document: meta });
    }
    // RP-34/35: the list the admin dialog reads. Metadata only — never a token
    // hash; a grant is shown with its state and can be revoked from here.
    if (method === 'GET' && tail === 'documents' && !docId) {
      const now = Date.now();
      const documents = (meeting.documents ?? []).map((d) => ({
        id: d.id, name: d.name, type: d.type, size: d.size, uploadedAt: d.uploadedAt,
        grants: (d.grants ?? []).map((g) => ({
          id: g.id, to: g.to, expiresAt: g.expiresAt, createdAt: g.createdAt,
          revokedAt: g.revokedAt ?? null, active: grantActive(g, now),
        })),
      }));
      return sendJson(res, 200, { roomId, documents, limits: { maxBytes: DOC_MAX_BYTES, maxCount: DOC_MAX_COUNT } });
    }
    if (method === 'GET' && tail === 'documents' && docId && !sub) {
      if (!doc) return sendJson(res, 404, { error: 'not-found' });
      const sent = sendDoc(doc);
      return sent ?? sendJson(res, 404, { error: 'not-found' });
    }
    if (method === 'POST' && tail === 'documents' && docId && sub === 'grants' && !grantId) {
      if (!doc) return sendJson(res, 404, { error: 'not-found' });
      const input = normalizeGrant(await body(req), Date.now());
      if (!input) return sendJson(res, 400, { error: 'invalid-input' });
      const token = newGrantToken();
      const grant = { id: newDocId(), to: input.to, tokenHash: hashToken(token), expiresAt: input.expiresAt, createdAt: Date.now() };
      (doc.grants ??= []).push(grant);
      store.save();
      return sendJson(res, 200, { ok: true, grant: { id: grant.id, to: grant.to, expiresAt: grant.expiresAt }, token });
    }
    if (method === 'DELETE' && tail === 'documents' && docId && sub === 'grants' && grantId) {
      const grant = doc?.grants?.find((g) => g.id === grantId);
      if (!grant) return sendJson(res, 404, { error: 'not-found' });
      grant.revokedAt = Date.now();
      store.save();
      return sendJson(res, 200, { ok: true, grant: { id: grant.id, revokedAt: grant.revokedAt } });
    }
    return sendJson(res, 405, { error: 'method-not-allowed' });
  }

  // RP-37: export the board that is on screen to a PDF. Host only; built here
  // from the in-memory board (strokes as vectors, images as JPEG), nothing is
  // fetched from outside.
  if (method === 'GET' && path.startsWith('/api/rooms/') && path.endsWith('/board.pdf')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/board.pdf'.length);
    const room = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!room) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, room)) return sendJson(res, 403, { error: 'forbidden' });
    const pdf = boardPdf(boardStoreFor(roomId).view());
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': pdf.length,
      'Content-Disposition': `attachment; filename="board-${roomId.slice(0, 8)}.pdf"`,
      'Cache-Control': 'no-store',
    });
    res.end(pdf);
    return true;
  }

  if (method === 'POST' && path.startsWith('/api/rooms/') && path.endsWith('/summary')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/summary'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, rec)) return sendJson(res, 403, { error: 'forbidden' });
    if (rec.e2ee) return sendJson(res, 409, { error: 'disabled' });
    const b = await body(req);
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    if (!b || typeof b !== 'object' || Array.isArray(b)) return sendJson(res, 400, { error: 'invalid' });
    if (b.consent !== true) return sendJson(res, 400, { error: 'consent' });
    if ((b.kind !== 'meeting' && b.kind !== 'lesson') || (b.language !== 'vi' && b.language !== 'en')) {
      return sendJson(res, 400, { error: 'invalid' });
    }
    if (!isSummaryGatewayReady()) return sendJson(res, 409, { error: 'disabled' });
    const lines = roomTranscripts.list(roomId);
    if (!lines.length) return sendJson(res, 400, { error: 'empty' });
    const release = roomTranscripts.acquireSummary(roomId);
    if (!release) return sendJson(res, 409, { error: 'busy' });
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);
    try {
      const settings = readSummaryGateway();
      const text = await summarizeTranscript(lines, b.kind, b.language, controller.signal, settings);
      if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
      return sendJson(res, 200, {
        text,
        kind: b.kind,
        language: b.language,
        linesUsed: lines.length,
        createdAt: Date.now(),
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : 'provider';
      const status = code === 'empty' || code === 'consent' || code === 'invalid' ? 400
        : code === 'disabled' || code === 'busy' ? 409
        : code === 'quota' ? 429
        : code === 'timeout' ? 504
        : code === 'interrupted' ? 499
        : 502;
      if (!res.writableEnded && !res.destroyed) return sendJson(res, status, { error: code });
      return true;
    } finally {
      res.off('close', onClose);
      release();
    }
  }

  if (method === 'DELETE' && path.startsWith('/api/rooms/') && path.endsWith('/transcript')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length, -'/transcript'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, rec)) return sendJson(res, 403, { error: 'forbidden' });
    roomTranscripts.clear(roomId);
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'DELETE' && path.startsWith('/api/rooms/')) {
    const s = validateSession(sessionCookie(req));
    if (!s) return sendJson(res, 401, { error: 'unauthorized' });
    const roomId = path.slice('/api/rooms/'.length);
    const rec = Object.values(store.data.rooms).find((r) => r.roomId === roomId);
    if (!rec) return sendJson(res, 404, { error: 'not-found' });
    if (!canHost(s, rec)) return sendJson(res, 403, { error: 'forbidden' });
    delete store.data.rooms[rec.inviteCode];
    store.save();
    roomTranscripts.clear(roomId);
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
    if (!canHost(s, rec)) return sendJson(res, 403, { error: 'forbidden' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    if (!canHost(s, rec)) return sendJson(res, 403, { error: 'forbidden' });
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
      if (!session || !canHost(session, rec)) {
        return sendJson(res, 200, { valid: true, waitingRoom: true, e2ee: rec.e2ee });
      }
    }
    return sendJson(res, 200, { valid: true, roomId: rec.roomId, name: rec.name, e2ee: rec.e2ee });
  }

  // --- Admin config (admin only) -----------------------------------------
  if (path === '/api/admin/protection') {
    const session = validateSession(sessionCookie(req));
    if (session?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    try {
      if (method === 'PUT') {
        const input = await body(req);
        if (!session.active()) return sendJson(res, 401, { error: 'unauthorized' });
        saveProtection(input);
        refreshAdmission();
      } else if (method !== 'GET') return sendJson(res, 405, { error: 'invalid' });
      return sendJson(res, 200, { settings: publicProtection(), stats: admissionStats() });
    } catch (e) {
      if (e instanceof Error && e.message === 'stale-protection') return sendJson(res, 409, { error: e.message });
      if (e instanceof Error && e.message === 'invalid-protection') {
        const field = 'field' in e && typeof e.field === 'string' ? e.field : undefined;
        return sendJson(res, 400, { error: e.message, field });
      }
      return sendJson(res, 500, { error: 'storage' });
    }
  }

  // RP-56a: the organisation's name and logo. Reading them is public (every
  // page needs them); changing them is admin-only. The logo type comes from
  // its bytes and its size is capped.
  if (path === '/api/branding' && method === 'GET') {
    const branding = readBranding();
    return sendJson(res, 200, { name: branding.name, hasLogo: !!branding.logo, logoVersion: branding.logo?.version ?? null, accent: branding.accent });
  }
  if (path === '/api/branding/logo' && method === 'GET') {
    const logo = readLogo();
    if (!logo) return sendJson(res, 404, { error: 'not-found' });
    const etag = `"${logo.version}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { etag, 'cache-control': 'no-cache' });
      res.end();
      return true;
    }
    res.writeHead(200, { 'content-type': logo.mime, 'content-length': String(logo.bytes.length), etag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(logo.bytes);
    return true;
  }
  if (path === '/api/admin/branding' || path === '/api/admin/branding' || path === '/api/admin/branding/logo') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    const brandingReply = () => {
      const branding = readBranding();
      return { name: branding.name, hasLogo: !!branding.logo, logoVersion: branding.logo?.version ?? null, accent: branding.accent, revision: branding.revision };
    };
    if (path === '/api/admin/branding' && method === 'GET') return sendJson(res, 200, brandingReply());
    try {
      if (path === '/api/admin/branding' && method === 'PUT') {
        const input = await body(req);
        if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
        if (input?.reset === true) {
          if (input.revision !== readBranding().revision) return sendJson(res, 409, { error: 'stale' });
          resetBranding();
        } else if (input && typeof input === 'object' && 'accent' in input) {
          saveBrandAccent(input);
        } else {
          saveBrandName(input);
        }
        return sendJson(res, 200, { ok: true, ...brandingReply() });
      }
      if (path === '/api/admin/branding/logo' && method === 'POST') {
        const revision = url.searchParams.get('revision');
        const raw = await readRaw(req, MAX_LOGO_BYTES);
        if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
        if (!raw) return sendJson(res, 413, { error: 'too-big' });
        saveBrandLogo(raw, revision);
        return sendJson(res, 200, { ok: true, ...brandingReply() });
      }
      if (path === '/api/admin/branding/logo' && method === 'DELETE') {
        removeBrandLogo();
        return sendJson(res, 200, { ok: true, ...brandingReply() });
      }
      return sendJson(res, 405, { error: 'invalid' });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      const status = message === 'stale' ? 409 : message === 'too-big' ? 413 : 400;
      const code = ['stale', 'too-big', 'invalid-image', 'contrast'].includes(message) ? message : 'invalid';
      return sendJson(res, status, { error: code });
    }
  }

  // RP-58: the n8n webhook. One event (meeting.ended), a destination the
  // administrator sets and can test, an event id per delivery, and an off switch.
  if (path === '/api/admin/webhook' || path === '/api/admin/webhook/test') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    if (path === '/api/admin/webhook' && method === 'GET') return sendJson(res, 200, readWebhook());
    if (path === '/api/admin/webhook' && method === 'PUT') {
      const input = await body(req);
      if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
      const result = saveWebhook(input);
      if (!result.ok) return sendJson(res, result.error === 'stale' ? 409 : result.error === 'invalid-url' || result.error === 'blocked-host' ? 400 : 400, { error: result.error });
      return sendJson(res, 200, { ok: true, ...result.settings });
    }
    if (path === '/api/admin/webhook/test' && method === 'POST') {
      if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
      if (!readWebhook().url) return sendJson(res, 409, { error: 'no-url' });
      const result = await sendEvent({ meetingId: 'test', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(),
        durationSeconds: 0, peakParticipants: 0, joins: 0 }, { test: true, force: true });
      return sendJson(res, 200, result);
    }
    return sendJson(res, 405, { error: 'invalid' });
  }

  // RP-55: preview and apply a configuration restore, and undo the last one.
  // A package that is not understood changes nothing; the state before a
  // restore is kept on disk for the undo.
  if (path === '/api/admin/config-restore') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    if (method === 'GET') return sendJson(res, 200, undoAvailable());
    if (method !== 'POST') return sendJson(res, 405, { error: 'invalid' });
    const input = await body(req);
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    if (input?.apply === true) {
      const result = applyRestore(input.package);
      return sendJson(res, result.ok ? 200 : result.error === 'storage' ? 503 : 400, result);
    }
    const preview = previewRestore(input?.package);
    return sendJson(res, preview.ok ? 200 : 400, preview);
  }

  if (path === '/api/admin/config-restore/undo' && method === 'POST') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    const result = undoRestore();
    return sendJson(res, result.ok ? 200 : result.error === 'none' ? 409 : 400, result);
  }

  // RP-54: configuration backup as a download with a manifest of what is and
  // is not included. Secrets and personal data are projected out.
  if (path === '/api/admin/config-backup' && method === 'GET') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    const backup = exportConfigBackup();
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="openroom-config-${backup.exportedAt.slice(0, 10)}.json"`,
      'cache-control': 'no-store',
    });
    res.end(JSON.stringify(backup, null, 2));
    return true;
  }

  // RP-53: statistics policy and the aggregate usage report. Statistics are
  // recorded only after the administrator approves the policy; the report is
  // aggregate only (no person, room or recording is identifiable in it).
  if (path === '/api/admin/usage-policy') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    try {
      if (method === 'GET') return sendJson(res, 200, readPolicy());
      if (method !== 'PUT') return sendJson(res, 405, { error: 'invalid' });
      const input = await body(req);
      if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
      return sendJson(res, 200, savePolicy(input));
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      return sendJson(res, message === 'stale' ? 409 : 400, { error: message === 'stale' ? 'stale' : 'invalid' });
    }
  }

  if (path === '/api/admin/usage' && method === 'GET') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    try {
      return sendJson(res, 200, usageReport({
        range: url.searchParams.get('range'), date: url.searchParams.get('date'),
        departmentId: url.searchParams.get('department'),
      }));
    } catch {
      return sendJson(res, 400, { error: 'invalid' });
    }
  }

  // RP-52: host CPU, memory and per-worker load for the administrator. Anything
  // not measurable or stale is reported as unknown, and no machine details
  // (host name, address, path, process id) are included.
  if (path === '/api/admin/resources' && method === 'GET') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, resourceReport(hostResources, sfu.workerReports()));
  }

  // RP-51: recording storage headroom for the administrator. Read-only: it
  // measures and warns, it never deletes, and an unmeasurable store is reported
  // as unmeasured rather than as safe.
  if (path === '/api/admin/storage' && method === 'GET') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, await storageReport(config.recordingsDir));
  }

  if (path === '/api/admin/ai') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res,401,{error:'unauthorized'});
    try {
      if (method === 'GET') return sendJson(res,200,aiSettings());
      if (method !== 'PUT') return sendJson(res,405,{error:'invalid'});
      const input = await body(req);
      if (!s.active()) return sendJson(res,401,{error:'unauthorized'});
      const settings = saveAI(input);
      pruneSummaries();
      return sendJson(res,200,settings);
    } catch (err) { return aiFailure(res,err); }
  }

  if (path === '/api/admin/summary-gateway') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    try {
      if (method === 'GET') return sendJson(res, 200, summaryGatewaySettings());
      if (method !== 'PUT') return sendJson(res, 405, { error: 'invalid' });
      const input = await body(req);
      if (!s.active()) return sendJson(res, 401, { error: 'unauthorized' });
      return sendJson(res, 200, saveSummaryGateway(input));
    } catch (err) { return aiFailure(res, err); }
  }

  const summary = /^\/api\/admin\/summaries\/([a-f0-9]{16})(\/cancel)?$/.exec(path);
  if (summary) {
    const session = validateSession(sessionCookie(req));
    if (session?.role !== 'admin') return sendJson(res,401,{error:'unauthorized'});
    const [,id,cancel] = summary;
    try {
      if (method === 'GET' && !cancel) return sendJson(res,200,summaries.get(id));
      if (cancel ? method !== 'POST' : !['PUT','DELETE'].includes(method)) {
        return sendJson(res,405,{error:'invalid'});
      }
      const input = await body(req);
      if (!session.active()) return sendJson(res,401,{error:'unauthorized'});
      if (cancel) return sendJson(res,200,summaries.cancel(id,input));
      if (method === 'DELETE') return sendJson(res,200,summaries.remove(id,input));
      const roomId = store.data.recordings[id]?.sessionId?.split(':')[0];
      if (roomId && Object.values(store.data.rooms).some(r => r.roomId === roomId && r.e2ee)) {
        return sendJson(res,409,{error:'disabled'});
      }
      const generation = driveGeneration;
      // A local part may also have a Drive copy. Bind the generation only on actual Drive reads.
      const current = (scope?: 'drive') => session.active() && (scope !== 'drive' || driveGeneration === generation);
      return sendJson(res,202,summaries.start(id,input,current));
    } catch (err) { return aiFailure(res,err); }
  }

  if (method === 'GET' && path === '/api/admin/config') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    return sendJson(res, 200, adminStatus());
  }

  if (method === 'PUT' && path === '/api/admin/recording-policy') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (!onlyFields(b, ['mode','days','storageRevision','driveRevision']) || !validPolicy({mode:b.mode, days:b.days}) ||
        typeof b.storageRevision !== 'string' || typeof b.driveRevision !== 'string') {
      return sendJson(res, 400, { error: 'invalid-policy' });
    }
    const { storageRevision, driveConnected } = adminStatus();
    if (b.storageRevision !== storageRevision || b.driveRevision !== driveRevision) {
      return sendJson(res, 409, { error: 'stale-policy' });
    }
    if (b.mode !== 'server' && !driveConnected) return sendJson(res, 409, { error: 'drive-required' });
    const previous = store.data.storage;
    store.data.storage = { policy: {mode:b.mode, days:b.days}, revision:randomUUID() };
    try { store.save(); }
    catch {
      store.data.storage = previous;
      return sendJson(res, 503, { error: 'storage-unavailable' });
    }
    return sendJson(res, 200, { ok:true, ...storageStatus(driveConnected) });
  }

  if (method === 'PUT' && path === '/api/admin/config') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const b = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (b === null) return sendJson(res, 400, { error: 'invalid-json' });
    if (!onlyFields(b, ['allowedDomains', 'fromEmail', 'driveFolderId', 'driveRevision'])) {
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
    if (b.driveFolderId !== undefined) {
      if (b.driveRevision !== driveRevision) return staleDrive(res);
      const d = adminStatus();
      if (d.driveSource !== 'environment' || d.driveMode === 'locked' || d.driveMode === 'oauth') return staleDrive(res);
      admin.driveFolderId = String(b.driveFolderId).trim();
      admin.driveFolderRevision = randomUUID();
    }
    store.commitAdmin(admin);
    if (b.allowedDomains !== undefined) invalidateLogins(email => email !== admin.email && !isEmailAllowed(email));
    if (b.driveFolderId !== undefined) driveChanged();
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

  if ((method === 'GET' && path === '/api/admin/drive/folders') ||
      (method === 'PUT' && path === '/api/admin/drive/folder')) {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, {error:'unauthorized'});
    const input = method === 'PUT' ? await body(req) : null;
    const revision = method === 'PUT' ? input?.driveRevision : url.searchParams.get('driveRevision');
    const check = () => {
      if (validateSession(sessionCookie(req)) !== s) throw new FolderError('unauthorized');
      if (revision !== driveRevision) throw new FolderError('stale-drive');
    };
    try {
      check();
      if (method === 'GET') {
        const page = await listFolders(check, url.searchParams.get('pageToken') ?? '');
        check();
        return sendJson(res, 200, {ok:true, ...page});
      }
      if (!onlyFields(input, ['driveRevision','mode','id','name'])) return sendJson(res,400,{error:'invalid-folder-id'});
      await changeRoot(input, check, driveChanged);
      return sendJson(res, 200, {ok:true, ...adminStatus()});
    } catch (err) {
      const error = err instanceof FolderError ? err.message : 'drive-unavailable';
      const code = error === 'unauthorized' ? 401 : error === 'stale-drive' ? 409 : error === 'drive-unavailable' ? 503 : 400;
      return sendJson(res, code, {error});
    }
  }

  if (method === 'PUT' && path === '/api/admin/drive/settings') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const input = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (input?.driveRevision !== driveRevision) return staleDrive(res);
    const { driveRevision: _, ...settings } = input;
    try {
      const error = applyDriveSettings(settings, driveFolderId => store.commitAdmin({ ...store.data.admin, driveFolderId, driveFolderRevision:randomUUID() }));
      if (error) return sendJson(res, error === 'disconnect-first' ? 409 : 400, { error });
      driveChanged();
      return sendJson(res, 200, { ok: true, ...adminStatus() });
    } catch { return sendJson(res, 503, { error: 'drive-unavailable' }); }
  }

  if (method === 'GET' && path === '/api/admin/drive/oauth-url') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const d = adminStatus();
    if (!d.oauthReady) return sendJson(res, 400, { error: 'drive-not-configured' });
    const redirectUri = url.searchParams.get('redirectUri') ?? '';
    const host = req.headers.host;
    const local = !!host && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
    if (!host || (redirectUri !== `https://${host}/api/drive/oauth-callback` &&
        !(local && redirectUri === `http://${host}/api/drive/oauth-callback`))) {
      return sendJson(res, 400, { error: 'invalid-redirect-uri' });
    }
    const state = generateRoomId() + generateRoomId();
    driveGeneration++;
    pendingDriveOauth = { state, redirectUri, active: s.active, expiresAt: Date.now() + 600_000 };
    return sendJson(res, 200, { url: buildOAuthUrl(d.driveClientId, redirectUri, state) });
  }

  if (method === 'DELETE' && path === '/api/admin/drive/oauth') {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const input = await body(req);
    if (validateSession(sessionCookie(req)) !== s) return sendJson(res, 401, { error: 'unauthorized' });
    if (input?.driveRevision !== driveRevision) return staleDrive(res);
    if (!onlyFields(input, ['driveRevision', 'confirmLegacy'])) return sendJson(res, 400, { error: 'invalid-drive' });
    const d = adminStatus();
    if (d.driveSource === 'locked') return sendJson(res, 503, { error: 'drive-unavailable' });
    const recover = d.driveMode === 'locked' && d.driveSource === 'environment';
    if (recover !== (input.confirmLegacy === true)) return staleDrive(res);
    try {
      // Persist the safe destination first. If removal fails, the token still blocks export.
      if (d.driveSource === 'environment' && store.data.admin.driveFolderId && (recover || d.driveMode === 'oauth')) {
        // Invalidate any service jobs predating this OAuth session before
        // disconnect can make that environment account effective again.
        store.commitAdmin({ ...store.data.admin, driveFolderRevision:randomUUID(),
          driveFolderId:recover ? '' : store.data.admin.driveFolderId });
        driveChanged();
      }
      disconnectDrive();
      driveChanged();
    } catch { return sendJson(res, 503, { error: 'drive-unavailable' }); }
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && path === '/api/drive/oauth-callback') {
    const code = url.searchParams.get('code');
    const pending = pendingDriveOauth;
    if (pending && pending.state === url.searchParams.get('state')) {
      pendingDriveOauth = undefined;
      const generation = driveGeneration;
      let d;
      try { d = effectiveDrive(); } catch { return redirectTo(res, '/admin?drive=error'); }
      if (code && d.mode === 'oauth' && pending.active() && Date.now() < pending.expiresAt) {
        const r = await exchangeCodeForToken(code, d.clientId, d.clientSecret, pending.redirectUri);
        if (r.ok && r.refreshToken && generation === driveGeneration && pending.active() && Date.now() < pending.expiresAt) {
          try {
            saveRefreshToken(r.refreshToken);
            driveChanged();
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
    const intent = recordingIntent();
    const id = generateRoomId();
    const fileName = String(url.searchParams.get('filename') ?? `recording-${Date.now()}.webm`).replace(/[^\w.\-]/g, '_');
    const metadata = recordingMeta(req.headers['x-openroom-part'],s);
    if (metadata.error) return sendJson(res,metadata.error,{error:'invalid-recording-part'});
    const roomName = metadata.roomName ?? String(url.searchParams.get('room') ?? 'Recording').slice(0, 120);
    const dir = config.recordingsDir;
    fs.mkdirSync(dir, { recursive: true });
    const filePath = nodePath.join(dir, `${id}.webm`);
    const disk=await fs.promises.statfs(dir);
    if (disk.bavail * disk.bsize < 512 * 1024 * 1024) return sendJson(res,507,{error:'disk-low'});
    const sha256 = await streamReqToFile(req, filePath);
    if (validateSession(sessionCookie(req)) !== s) {
      await fs.promises.rm(filePath, { force: true });
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    // A room transfer can invalidate authority without revoking the login.
    if (recordingMeta(req.headers['x-openroom-part'], s).error) {
      await fs.promises.rm(filePath, { force: true });
      return sendJson(res, 403, { error: 'invalid-recording-part' });
    }
    const size = fs.statSync(filePath).size;
    const uploadedAt = Date.now();
    const day = recordingDay(url.searchParams.get('day'), uploadedAt);
    // A retried part keeps its identity: same content returns the stored part,
    // different content is a conflict. Permission was checked above on every try.
    const part = partIdentity(s.email, metadata.fields ?? {});
    try {
      if (part) {
        const outcome = await withPartLock(partKey(part), () => {
          const existing = storedPart(part);
          if (existing) return compareContent(existing, sha256, size);
          saveRecording({...metadata.fields, id, recorder: part.recorder, roomName, fileName, size, uploadedAt}, day, sha256, intent, driveInitialized);
          return { kind: 'stored' as const, id, size };
        });
        if (outcome.kind !== 'stored') {
          await fs.promises.rm(filePath, { force: true });
          if (outcome.kind === 'same') {
            logger.info(`[recording] ${s.email} re-sent ${fileName}; already stored as ${outcome.id}`);
            return sendJson(res, 200, { ok: true, id: outcome.id, size: outcome.size, duplicate: true });
          }
          logger.warn(`[recording] ${s.email} sent different bytes for ${fileName}; kept ${outcome.id}`);
          return sendJson(res, 409, { error: 'part-conflict', id: outcome.id });
        }
      } else {
        saveRecording({...metadata.fields, id, roomName, fileName, size, uploadedAt}, day, sha256, intent, driveInitialized);
      }
    } catch {
      await fs.promises.rm(filePath, { force: true });
      return sendJson(res, 503, { error:'storage-unavailable' });
    }
    pruneSummaries();
    logger.info(`[recording] ${s.email} uploaded ${fileName} (${size} bytes)`);
    return sendJson(res, 200, { ok: true, id, size });
  }

  const retry = /^\/api\/recordings\/([^/]+)\/retry$/.exec(path);
  if (method === 'POST' && retry) {
    const s = validateSession(sessionCookie(req));
    if (s?.role !== 'admin') return sendJson(res, 401, { error:'unauthorized' });
    const id = retry[1];
    if (!Object.hasOwn(store.data.recordings,id)) return sendJson(res, 404, { error:'not-found' });
    try {
      if (!retryRecording(store.data.recordings[id], driveInitialized)) {
        return sendJson(res, 409, { error:'not-retryable' });
      }
      return sendJson(res, 200, { ok:true });
    } catch { return sendJson(res, 503, { error:'storage-unavailable' }); }
  }

  if (method === 'GET' && path === '/api/recordings') {
    const s = validateSession(sessionCookie(req));
    if (!s || s.role !== 'admin') return sendJson(res, 401, { error: 'unauthorized' });
    const { recordings, driveConnected } = listRecordings();
    return sendJson(res, 200, { recordings, ...storageStatus(driveConnected) });
  }

  const libraryDelete = /^\/api\/recordings\/([a-f0-9]{16})\/(local|entry)$/.exec(path);
  if (method === 'DELETE' && libraryDelete) {
    const session = validateSession(sessionCookie(req));
    if (session?.role !== 'admin') return sendJson(res,401,{error:'unauthorized'});
    const [,id,kind] = libraryDelete;
    const rec = store.data.recordings[id];
    if (!rec || rec.id !== id) return sendJson(res,404,{error:'not-found'});
    const file = nodePath.join(config.recordingsDir,`${id}.webm`);
    if (recordingStatus(rec).sync === 'pending') return sendJson(res,409,{error:'busy'});
    if (kind === 'entry') {
      try {
        fs.lstatSync(file);
        return sendJson(res,409,{error:'local-present'});
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return sendJson(res,503,{error:'storage-unavailable'});
      }
      if (!rec.driveId) return sendJson(res,409,{error:'no-drive-copy'});
      delete store.data.recordings[id];
      try { store.save(); } catch { store.data.recordings[id] = rec; return sendJson(res,503,{error:'storage-unavailable'}); }
      pruneSummaries();
    } else {
      const generation = driveGeneration;
      const current = () => session.active() && generation === driveGeneration && store.data.recordings[id] === rec;
      if (!await releaseLocal(rec,file,driveAccessToken,current)) return sendJson(res,409,{error:'copy-not-verified'});
    }
    return sendJson(res,200,{ok:true});
  }

  const driveDownload = /^\/api\/recordings\/([a-f0-9]{16})\/drive$/.exec(path);
  if (method === 'GET' && driveDownload) {
    const session = validateSession(sessionCookie(req));
    if (session?.role !== 'admin') return sendJson(res,401,{error:'unauthorized'});
    const rec = store.data.recordings[driveDownload[1]];
    if (!rec?.driveId || rec.id !== driveDownload[1]) return sendJson(res,404,{error:'not-found'});
    const generation = driveGeneration;
    const current = () => session.active() && generation === driveGeneration && store.data.recordings[rec.id] === rec;
    const served = await serveDriveMedia(res,rec,session.email,current,driveAccessToken);
    if (!served) return sendJson(res, session.active() ? 502 : 401, {error:'drive-unavailable'});
    return true;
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
    auditMedia(s.email,id);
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
    if (rec.driveId || recordingStatus(rec).sync === 'pending') return sendJson(res,409,{error:'use-library'});
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    delete store.data.recordings[id];
    store.save();
    pruneSummaries();
    logger.info(`[recording] ${s.email} deleted recording ${id}`);
    return sendJson(res, 200, { ok: true });
  }

  return false;
}