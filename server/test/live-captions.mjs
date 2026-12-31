import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { io: ioClient } = require('../../client/node_modules/socket.io-client');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-captions-'));
process.env.DATA_DIR = dir;

const gwHits = [];
const mockGw = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  gwHits.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: '## Overview\n- Meeting summary ok' } }] }));
});
await new Promise(ok => mockGw.listen(0, '127.0.0.1', ok));
const gwUrl = `http://127.0.0.1:${mockGw.address().port}/v1`;
process.env.SUMMARY_GW_URL = gwUrl;

const { store } = await import('../dist/store.js');
const { handleApi } = await import('../dist/httpApi.js');
const { issueSession } = await import('../dist/auth.js');
const { createSignalingServer } = await import('../dist/signaling/signalingServer.js');
const { saveSummaryGateway, summaryGatewaySettings } = await import('../dist/summaryGateway.js');
const { createMeeting } = await import('../dist/sessions.js');
const { RoomTranscriptStore, sanitizeCaptionText, validCaptionLang } = await import('../dist/roomTranscript.js');
const { Room } = await import('../dist/sfu/Room.js');

// Stub SFU manager for signaling caption gating tests (no real UDP/media needed).
const fakeRooms = new Map();
const fakeSfu = {
  getRoom: (id) => fakeRooms.get(id),
  getOrCreateRoom: async (id) => {
    if (!fakeRooms.has(id)) {
      const r = new Room(id);
      r.router = { rtpCapabilities: { codecs: [] } };
      fakeRooms.set(id, r);
    }
    return fakeRooms.get(id);
  },
  listRooms: () => [...fakeRooms.values()],
  get roomCount() { return fakeRooms.size; },
};

const httpSrv = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, fakeSfu)) { res.writeHead(404); res.end(); }
});
const ioSrv = createSignalingServer(httpSrv, fakeSfu);
await new Promise(ok => httpSrv.listen(0, '127.0.0.1', ok));

after(() => {
  ioSrv.close();
  httpSrv.close();
  mockGw.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const origin = `http://127.0.0.1:${httpSrv.address().port}`;
const adminEmail = 'admin@example.test';
store.commitAdmin({ ...store.data.admin, configured: true, email: adminEmail, allowedDomains: ['example.test'] });
const adminCookie = issueSession(adminEmail, 'admin');
const gwKey = 'gw-live-' + randomUUID();
saveSummaryGateway({
  revision: summaryGatewaySettings().revision,
  enabled: true,
  summaryModel: 'gw-test',
  language: 'en',
  apiKey: gwKey,
});

function createRoom(name, e2ee) {
  const roomId = `room-${randomUUID().slice(0, 8)}`;
  const inviteCode = randomUUID().slice(0, 8).toUpperCase();
  store.data.rooms[inviteCode] = {
    roomId,
    inviteCode,
    name,
    hostEmail: adminEmail,
    createdAt: Date.now(),
    inviteExpiresAt: Date.now() + 3600_000,
    ...(e2ee ? { e2ee } : {}),
  };
  createMeeting(roomId, inviteCode, name, adminEmail);
  store.save();
  return { roomId, inviteCode };
}

function connectSocket(cookie) {
  return new Promise((resolve, reject) => {
    const s = ioClient(origin, {
      transports: ['websocket'],
      extraHeaders: { origin, ...(cookie ? { cookie: `__Host-openroom=${cookie}` } : {}) },
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function waitForEvent(socket, event, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.off(event, onEv); reject(new Error(`timeout:${event}`)); }, timeoutMs);
    const onEv = (data) => { clearTimeout(timer); resolve(data); };
    socket.once(event, onEv);
  });
}

test('RoomTranscriptStore enforces bounds, sanitization, and rate limits', () => {
  const s = new RoomTranscriptStore();
  assert.equal(validCaptionLang('vi'), true);
  assert.equal(validCaptionLang('zh-Hans'), true);
  assert.equal(validCaptionLang('en;drop'), false);
  assert.equal(sanitizeCaptionText('  hi\n\tthere\u202e! ', 10), 'hi there !');

  assert.equal(s.allowPartial('p1', 1000), true);
  assert.equal(s.allowPartial('p1', 1100), false);
  assert.equal(s.allowPartial('p1', 1200), true);

  for (let i = 0; i < 30; i++) assert.equal(s.allowCommit('p1', 2000 + i), true);
  assert.equal(s.allowCommit('p1', 2050), false);
  assert.equal(s.allowCommit('p1', 62_100), true);

  for (let i = 0; i < 2005; i++) {
    s.appendCommit('r1', { peerId: 'p1', displayName: 'A', lang: 'vi', text: `line ${i}`, ts: i });
  }
  assert.equal(s.count('r1'), 2000);
  assert.equal(s.list('r1')[0].text, 'line 5');
  assert.ok(s.acquireSummary('r1'));
  assert.equal(s.acquireSummary('r1'), null);
});

test('captions respect speaker mic state, break pause, E2EE ban, and summarize via text-only gateway', async () => {
  const normal = createRoom('Caption Test');
  const host = await connectSocket(adminCookie);
  const guest = await connectSocket();

  const hostAck = await emitAck(host, 'join', { role: 'host', roomId: normal.roomId, displayName: 'HostOne' });
  assert.equal(hostAck.ok, true);
  assert.equal(hostAck.captionsAllowed, true);
  assert.equal(hostAck.summaryGatewayReady, true);

  const guestAck = await emitAck(guest, 'join', { role: 'guest', inviteCode: normal.inviteCode, displayName: 'GuestOne' });
  assert.equal(guestAck.ok, true);
  assert.equal(guestAck.captionsAllowed, true);

  // Guest without speak permission cannot emit captions.
  let leaked = false;
  host.on('caption:commit', () => { leaked = true; });
  guest.emit('caption:commit', { lang: 'vi', text: 'unauthorized caption' });
  await new Promise(r => setTimeout(r, 150));
  assert.equal(leaked, false);

  // Host without active audioProducer cannot emit captions either.
  let hostLeaked = false;
  guest.on('caption:commit', () => { hostLeaked = true; });
  host.emit('caption:commit', { lang: 'vi', text: 'no mic yet' });
  await new Promise(r => setTimeout(r, 150));
  assert.equal(hostLeaked, false);

  // Attach an active mic producer on host peer directly in stubbed room.
  const hostPeer = fakeRooms.get(normal.roomId).getPeer(hostAck.selfId);
  hostPeer.producers.set('mic-1', { id: 'mic-1', kind: 'audio', paused: false, closed: false, appData: { mediaType: 'mic' }, close() { this.closed = true; } });
  hostPeer.lastAudioActiveAt = Date.now();

  const gotPartial = waitForEvent(guest, 'caption:partial');
  host.emit('caption:partial', { lang: 'vi', text: 'Xin chào\u202e' });
  const partial = await gotPartial;
  assert.equal(partial.text, 'Xin chào');
  assert.equal(partial.lang, 'vi');

  const gotCommit = waitForEvent(guest, 'caption:commit');
  host.emit('caption:commit', { lang: 'vi', text: 'Hôm nay chốt lịch phát hành.' });
  const commit = await gotCommit;
  assert.equal(commit.displayName, 'HostOne');
  assert.equal(commit.text, 'Hôm nay chốt lịch phát hành.');

  // Host summarizes live transcript -> mock GW gets ONLY /v1/chat/completions.
  const sumRes = await fetch(`${origin}/api/rooms/${normal.roomId}/summary`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-openroom': '1',
      cookie: `__Host-openroom=${adminCookie}`,
    },
    body: JSON.stringify({ kind: 'meeting', language: 'en', consent: true }),
  });
  assert.equal(sumRes.status, 200);
  const sumJson = await sumRes.json();
  assert.match(sumJson.text, /Meeting summary ok/);
  assert.equal(sumJson.linesUsed, 1);
  assert.equal(gwHits.length, 1);
  assert.equal(gwHits[0].url, '/v1/chat/completions');
  assert.equal(gwHits[0].auth, `Bearer ${gwKey}`);
  assert.match(gwHits[0].body.messages[1].content, /HostOne \(vi\): Hôm nay chốt lịch phát hành\./);

  // Break clears live captions and rejects further emits.
  const gotClear = waitForEvent(guest, 'caption:clear');
  const pauseAck = await emitAck(host, 'meeting:pause', { until: null });
  assert.equal(pauseAck.ok, true);
  await gotClear;
  hostPeer.producers.set('mic-2', { id: 'mic-2', kind: 'audio', paused: false, closed: false, appData: { mediaType: 'mic' }, close() { this.closed = true; } });
  let breakLeaked = false;
  guest.once('caption:commit', () => { breakLeaked = true; });
  host.emit('caption:commit', { lang: 'vi', text: 'during break' });
  await new Promise(r => setTimeout(r, 150));
  assert.equal(breakLeaked, false);

  // Host can clear transcript via DELETE.
  const clrRes = await fetch(`${origin}/api/rooms/${normal.roomId}/transcript`, {
    method: 'DELETE',
    headers: { origin, 'x-openroom': '1', cookie: `__Host-openroom=${adminCookie}` },
  });
  assert.equal(clrRes.status, 200);

  // E2EE room disables captions and rejects live summary API.
  const e2eeHash = 'a'.repeat(64);
  const enc = createRoom('Protected', e2eeHash);
  const eHost = await connectSocket(adminCookie);
  const eAck = await emitAck(eHost, 'join', { role: 'host', roomId: enc.roomId, displayName: 'EncHost', e2ee: e2eeHash });
  assert.equal(eAck.ok, true);
  assert.equal(eAck.captionsAllowed, false);
  assert.equal(eAck.summaryGatewayReady, false);

  const eSumRes = await fetch(`${origin}/api/rooms/${enc.roomId}/summary`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-openroom': '1',
      cookie: `__Host-openroom=${adminCookie}`,
    },
    body: JSON.stringify({ kind: 'meeting', language: 'en', consent: true }),
  });
  assert.equal(eSumRes.status, 409);
  assert.equal(gwHits.length, 1);

  host.disconnect();
  guest.disconnect();
  eHost.disconnect();
});
