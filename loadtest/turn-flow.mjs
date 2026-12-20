// Disposable local server + real Socket.IO/mediasoup; isolated debug OTP in memory, no provider.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { io } from 'socket.io-client';

const port = '31013';
const probe = createServer().listen(Number(port), '127.0.0.1');
await once(probe, 'listening');
probe.close();
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(join(tmpdir(), 'turn-flow-'));
const authHeaders = { origin: base, 'x-openroom': '1', 'content-type': 'application/json' };
const secret = randomBytes(32).toString('hex');
const guest = io(base, { autoConnect: false, reconnection: false });
let host;
const req = (socket, event, data) => socket.timeout(2500).emitWithAck(event, data);
let child;
try {
  process.env.DATA_DIR = dir;
  const { store } = await import('../server/dist/store.js');
  const { createMeeting } = await import('../server/dist/sessions.js');
  const roomId = 'turn-test';
  const inviteCode = randomBytes(8).toString('hex').toUpperCase();
  const email = 'test@example.test';
  Object.assign(store.data.admin, { configured: true, email, allowedDomains: ['example.test'] });
  store.data.rooms[inviteCode] = { roomId, inviteCode, hostEmail: email, name: 'test', createdAt: Date.now() };
  createMeeting(roomId, inviteCode, 'test', email);
  child = spawn(process.execPath, [fileURLToPath(new URL('../server/dist/index.js', import.meta.url))], {
    stdio: 'ignore', env: {
      LOG_OTP: '1', DATA_DIR: dir, HOST: '127.0.0.1', PORT: port, ANNOUNCED_IP: '127.0.0.1', MEDIA_WORKERS: '1',
      TURN_URLS: 'turn:127.0.0.1:3478', RTC_MIN_PORT: '53300', RTC_MAX_PORT: '53340', ICE_TRANSPORT_POLICY: 'relay', TURN_SHARED_SECRET: secret,
    },
  });
  for (let i = 0; i < 60; ++i) {
    await wait(100);
    assert.equal(child.exitCode, null, 'disposable server failed');
    if (await fetch(base + '/health').then(r => r.ok, () => false)) break;
    assert.ok(i < 59, 'disposable server did not become ready');
  }
  const login = (path, data) => fetch(`${base}/api/auth/${path}`, {
    method: 'POST', headers: authHeaders, body: JSON.stringify(data),
  });
  const { debugCode } = await (await login('request-otp', { email })).json();
  const session = await login('verify-otp', { email, code: debugCode });
  const cookie = session.headers.get('set-cookie')?.split(';')[0];
  assert.ok(session.ok && cookie);
  host = io(base, { extraHeaders: { origin: base, cookie }, reconnection: false });
  guest.connect();
  const refresh = transportId => req(guest, 'refreshIceServers', { transportId });
  const denied = (response, reason) => {
    assert.equal(response.error, reason);
    assert.ok(!response.iceServers);
  };
  denied(await req(guest, 'createTransport', { direction: 'recv' }), 'not-joined');
  assert.ok((await req(host, 'join', { role: 'host', roomId, displayName: 'Host' })).ok);
  const info = await req(guest, 'join', { inviteCode, displayName: 'Guest' });
  assert.ok(info.ok && !info.canSpeak && !info.iceServers);
  denied(await req(guest, 'produce', {}), 'not-authorized');
  const send = await req(host, 'createTransport', { direction: 'send' });
  const recv = await req(guest, 'createTransport', { direction: 'recv' });
  assert.ok(send.ok && recv.ok && recv.iceTransportPolicy === 'relay');
  assert.ok(recv.iceServers[0].credential !== send.iceServers[0].credential);
  assert.ok(!JSON.stringify([send, recv]).includes(secret));
  denied(await refresh(send.id), 'transport-not-found');
  denied(await refresh(undefined), 'transport-not-found');
  const next = await refresh(recv.id);
  assert.ok(next.ok && next.turnRefreshMs > 0 && next.iceServers[0].credential === recv.iceServers[0].credential);
  const approved = once(guest, 'speak-approved', { signal: AbortSignal.timeout(2500) });
  host.emit('approve-speak', { peerId: info.selfId });
  await approved;
  const rooms = await fetch(base + '/debug').then(r => r.json());
  assert.ok(!JSON.stringify(rooms).includes(secret));
  assert.ok(rooms[0].peers.every(p => p.producers.length === 0));
  assert.ok((await req(host, 'meeting:pause', {})).ok);
  denied(await refresh(recv.id), 'on-break');
  denied(await req(guest, 'createTransport', { direction: 'recv' }), 'on-break');
  assert.ok((await req(host, 'meeting:resume', {})).ok);
  denied(await refresh(recv.id), 'transport-not-found');
  const resumed = await req(guest, 'createTransport', { direction: 'recv' });
  assert.ok(resumed.ok && resumed.iceServers[0].credential !== recv.iceServers[0].credential);
  guest.emit('leave');
  denied(await refresh(resumed.id), 'not-joined');
  console.log('PASS: TURN issuance, isolation, permission, break, resume and leave gates');
} finally {
  guest.close(); host?.close();
  if (child && child.exitCode === null) {
    const exit = once(child, 'exit');
    child.kill(); await exit;
  }
  rmSync(dir, { recursive: true, force: true });
}
