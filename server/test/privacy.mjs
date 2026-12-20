import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openroom-privacy-'));
process.env.DATA_DIR = dir;
process.env.RECORDINGS_DIR = path.join(dir, 'recordings');
const file = path.join(dir, 'openroom.json');
const email = 'admin@example.test';
const admin = randomBytes(32).toString('hex'), host = randomBytes(32).toString('hex');
const idOf = token => 'cookie:' + createHash('sha256').update(token).digest('hex');
const expiresAt = Date.now() + 3600_000;
// Existing stores have no privacy settings or download log.
fs.writeFileSync(file, JSON.stringify({ sessions: {
  [idOf(admin)]: { role: 'admin', email, expiresAt },
  [idOf(host)]: { role: 'host', email: 'host@example.test', expiresAt },
} }));
const { store } = await import('../dist/store.js');
const { handleApi } = await import('../dist/httpApi.js');
const server = http.createServer(async (req, res) => {
  try {
    if (!await handleApi(req, res, { getRoom: () => undefined })) res.writeHead(404).end();
  } catch { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(Number(process.env.PRIVACY_TEST_PORT || 0), '127.0.0.1', resolve));
after(() => {
  server.close();
  server.closeAllConnections();
  fs.rmSync(dir, { recursive: true, force: true });
});
const endpoint = '/api/admin/privacy';
function request(route = endpoint, method = 'GET', session = admin, data) {
  return fetch(`http://127.0.0.1:${server.address().port}${route}`, {
    method, headers: { cookie: `__Host-openroom=${session}`, origin: `http://127.0.0.1:${server.address().port}`, 'x-openroom':'1' }, body: JSON.stringify(data),
  });
}
const retention = retentionDays => request(endpoint, 'PUT', admin, { retentionDays });

test('only admins can set a whole-day policy, disabled on upgrade and persisted on restart', async () => {
  assert.equal((await request()).status, 200);
  assert.equal((await request()).headers.get('cache-control'), 'no-store');
  assert.equal((await (await request()).json()).retentionDays, 0);
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.equal((await request(endpoint, method, '')).status, 401);
    assert.equal((await request(endpoint, method, host, method === 'PUT' ? { retentionDays: 1 } : undefined)).status, 401);
  }
  for (const invalid of [null, '1', -1, 0.5, 3651]) assert.equal((await retention(invalid)).status, 400);
  assert.equal((await retention(30)).status, 200);
  const restart = await import('../dist/store.js?restart');
  assert.equal(restart.store.data.retentionDays, 30);
  assert.equal((await retention(0)).status, 200);
});

test('audit only authorized recording downloads, durable before streaming, no secrets', async () => {
  const id = 'part';
  const route = '/api/recordings/' + id;
  store.data.recordings[id] = { id, roomName: 'Room', fileName: 'clip.webm', size: 4, uploadedAt: Date.now() };
  assert.equal((await request(route)).status, 404);
  fs.mkdirSync(process.env.RECORDINGS_DIR);
  fs.writeFileSync(path.join(process.env.RECORDINGS_DIR, id + '.webm'), 'clip');
  assert.equal((await request(route, 'GET', host)).status, 401);
  const result = await request(route + '?email=other@example.test');
  assert.equal(await result.text(), 'clip');
  assert.equal(result.headers.get('cache-control'), 'no-store');
  const { downloads } = await (await request()).json();
  assert.equal(downloads.length, 1);
  assert.ok(Number.isSafeInteger(downloads[0].ts));
  assert.deepEqual(downloads[0], { ts: downloads[0].ts, email, recordingId: id });
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).downloads, downloads);
  fs.mkdirSync(file + '.tmp');
  try {
    assert.equal((await request(route)).status, 500, 'do not serve when audit cannot commit');
    assert.equal(store.data.downloads.length, 1);
  } finally { fs.rmdirSync(file + '.tmp'); }
});

const meetings = await import('../dist/sessions.js');
const day = 86400_000;
const analytics = async () => (await request('/api/admin/analytics')).json();
function oldMeeting(id) {
  meetings.createMeeting(id, id, id, email);
  const m = store.data.meetings[id];
  m.createdAt -= 3 * day;
  m.events.push({ ts: m.createdAt, type: 'joined', displayName: 'Old' });
  m.joins = 1;
  m.uniqueNames.push('Old');
  return m;
}

test('retention expires closed and idle history, old names and audit but preserves live state', async () => {
  const old = oldMeeting('closed');
  old.closedAt = Date.now() - 2 * day;
  const recent = oldMeeting('recent');
  recent.closedAt = Date.now();
  oldMeeting('idle');
  oldMeeting('live');
  meetings.logMeetingEvent('live', 'joined', 'Current');
  const clock = meetings.status('live');
  store.data.downloads.push({ email, recordingId: 'old', ts: old.closedAt });
  store.prune();
  assert.equal((await analytics()).totalSessions, 4, 'default preserves old data');
  assert.equal((await retention(1)).status, 200);
  assert.equal((await analytics()).totalSessions, 2);
  const disk = JSON.parse(fs.readFileSync(file));
  assert.equal(disk.meetings.closed, undefined);
  assert.deepEqual(disk.meetings.live.uniqueNames, ['Current']);
  assert.deepEqual(disk.meetings.recent.events, []);
  assert.equal(disk.downloads.length, 1);
  assert.equal(meetings.status('live').since, clock.since);
  meetings.logMeetingEvent('idle', 'joined', 'New');
  assert.equal(store.data.meetings.idle.joins, 1);
  assert.equal((await analytics()).totalSessions, 3);
  oldMeeting('hourly').closedAt = Date.now() - day;
  store.prune();
  assert.equal(store.data.meetings.hourly, undefined);
});

test('purge clears reports and audit atomically, retaining invites, clocks, configuration and recordings', async () => {
  const purge = () => request(endpoint, 'DELETE');
  store.data.rooms.live = { roomId: 'live', inviteCode: 'live', name: 'Live', hostEmail: email, createdAt: Date.now() };
  meetings.pause('idle', null);
  const paused = meetings.status('idle').pause;
  const since = meetings.status('live').since;
  fs.mkdirSync(file + '.tmp');
  try {
    assert.equal((await purge()).status, 500);
    assert.equal((await analytics()).totalSessions, 3);
  } finally { fs.rmdirSync(file + '.tmp'); }
  assert.equal((await purge()).status, 200);
  assert.equal((await analytics()).totalSessions, 0);
  assert.deepEqual((await (await request('/api/admin/sessions')).json()).meetings, []);
  const disk = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(disk.downloads, []);
  assert.equal(disk.retentionDays, 1);
  assert.ok(disk.recordings.part);
  assert.ok(disk.rooms.live);
  assert.ok(!disk.meetings.recent);
  assert.deepEqual(disk.meetings.live.events, []);
  assert.deepEqual(disk.meetings.live.uniqueNames, []);
  assert.deepEqual(disk.meetings.idle.clock.history, []);
  assert.deepEqual(meetings.status('idle').pause, paused);
  assert.equal(meetings.status('live').since, since);
  meetings.resume('idle');
  meetings.logMeetingEvent('live', 'joined', 'New', 'guest');
  assert.equal((await analytics()).totalJoins, 1);
});

test('no stale names after event rollover, no pre-purge minutes in new analytics', async () => {
  const m = oldMeeting('rolled');
  m.events = [{ts: Date.now(), type: 'joined', displayName: 'Recent'}];
  m.uniqueNames.push('Recent');
  store.prune();
  assert.deepEqual(store.data.meetings.rolled.uniqueNames, ['Recent']);
  store.data.meetings.live.clock.elapsed = 600_000;
  assert.equal((await request(endpoint, 'DELETE')).status, 200);
  meetings.logMeetingEvent('live', 'joined', 'After', 'guest');
  assert.equal((await analytics()).totalMinutes, 0);
  assert.ok(meetings.status('live').elapsed >= 600_000, 'operational clock unaffected');
  const sessions = await (await request('/api/admin/sessions')).json();
  assert.equal(sessions.meetings[0].durationMin, 0);
});

test('a long break is not permission to retain expired attendance or analytics', async () => {
  const m = oldMeeting('break');
  m.clock = { elapsed: 600_000, since: null, pause: { at: m.createdAt, until: null }, round: 1, history: [] };
  store.prune();
  assert.ok(meetings.status('break').pause);
  assert.equal(store.data.meetings.break.joins, 0);
  assert.equal((await analytics()).totalSessions, 1);
  meetings.resume('break');
  meetings.stop('break');
  meetings.closeMeeting('break');
  assert.equal(store.data.meetings.break, undefined, 'no hidden history left when a cleared room closes');
});

test('an operational clock retained during deletion expires once no longer needed', () => {
  const m = oldMeeting('finished');
  m.historyCleared = true;
  m.clock = { elapsed: 600_000, since: null, pause: null, round: 2, history: [] };
  store.prune();
  assert.equal(store.data.meetings.finished.clock, undefined);
});

for (const mode of ['purge', 'expiry']) {
  test(`${mode} removes the first join timestamp from a reused room on disk`, t => {
    const roomId = `reused-${mode}`, inviteCode = `invite-${mode}`;
    const createdAt = Date.now() - 3 * day;
    let now = createdAt;
    t.mock.method(Date, 'now', () => now);
    store.data.rooms[inviteCode] = { roomId, inviteCode, name: 'Room', hostEmail: email, createdAt };
    meetings.createMeeting(roomId, inviteCode, 'Room', email);
    store.retain(1, true);
    now += day;
    meetings.logMeetingEvent(roomId, 'joined', 'Guest', 'guest');
    assert.equal(store.data.meetings[roomId].createdAt, now, 'new report starts at first join');
    now += 2 * day;
    store.retain(1, mode === 'purge');
    const cleared = JSON.parse(fs.readFileSync(file)).meetings[roomId];
    assert.equal(cleared.historyCleared, true);
    assert.equal(cleared.createdAt, createdAt);
    meetings.logMeetingEvent(roomId, 'joined', 'Next', 'guest');
    assert.equal(store.data.meetings[roomId].createdAt, now);
    assert.equal(store.data.meetings[roomId].joins, 1);
  });
}

test('a policy change cannot be authorized with a session revoked while reading the body', async () => {
  const { Readable } = await import('node:stream');
  const req = Readable.from((async function* () {
    delete store.data.sessions[idOf(admin)];
    yield JSON.stringify({ retentionDays: 365 });
  })());
  Object.assign(req, { url: endpoint, method: 'PUT', headers: { cookie: `__Host-openroom=${admin}`, host: 'localhost', origin: 'http://localhost', 'x-openroom': '1' } });
  const res = new http.ServerResponse(req);
  await handleApi(req, res, {});
  assert.equal(res.statusCode, 401);
  assert.equal(store.data.retentionDays, 1);
});
