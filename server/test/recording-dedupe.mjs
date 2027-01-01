import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-dedupe-'));
Object.assign(process.env, { DATA_DIR: dir, RECORDINGS_DIR: path.join(dir, 'recordings'), DRIVE_CLIENT_SECRET: '', DRIVE_CLIENT_ID: '', DRIVE_VAULT_KEY: '', DRIVE_SERVICE_ACCOUNT: '' });
const { store } = await import('../dist/store.js');
const { handleApi } = await import('../dist/httpApi.js');
const { issueSession } = await import('../dist/auth.js');
const server = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404); res.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const origin = `http://127.0.0.1:${server.address().port}`;
const email = 'admin@example.test';
store.commitAdmin({ ...store.data.admin, configured: true, email, allowedDomains: ['example.test'] });
const admin = issueSession(email, 'admin');
const host = issueSession('host@example.test', 'host');
const other = issueSession('other@example.test', 'host');
const localFetch = fetch;
const { createMeeting } = await import('../dist/sessions.js');
const roomId = 'abc123456789abcd';
createMeeting(roomId, 'demo', 'Physics', email);
const section = crypto.randomUUID();
const startedAt = Date.now();
const headers = (token) => ({ origin, 'X-OpenRoom': '1', cookie: `__Host-openroom=${token}` });
const files = () => fs.existsSync(path.join(dir, 'recordings')) ? fs.readdirSync(path.join(dir, 'recordings')) : [];
const records = () => Object.values(store.data.recordings);
async function upload(part, body = 'fixture', token = admin, overrides = {}) {
  const meta = { roomId, section, part, startedAt, durationMs: 3500, ...overrides };
  return localFetch(origin + '/api/recordings?room=Physics', { method: 'POST', headers: { ...headers(token), 'x-openroom-part': JSON.stringify(meta) }, body });
}
async function call(url, body, token = admin, method = body ? 'PUT' : 'GET') {
  const r = await localFetch(`${origin}/api/${url}`, { method, redirect: 'manual', headers: { origin, 'content-type': 'application/json', 'x-openroom': '1', cookie: `__Host-openroom=${token}` }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, data: text ? JSON.parse(text) : {} };
}
const drive = await import('../dist/driveVault.js');
const cfg = async () => (await call('admin/config')).data;
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Fake Google endpoints: count real upload/verify requests so a duplicate part
// can be shown to produce exactly one Drive job.
function provider(t) {
  const state = { uploads: 0, checks: 0, ids: 0, files: new Map(), folders: new Map() };
  t.mock.method(globalThis, 'fetch', async (input, opts = {}) => {
    const u = new URL(input);
    if (u.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'access' });
    if (u.pathname === '/drive/v3/files/generateIds') return Response.json({ ids: ['clip' + (++state.ids)] });
    if (u.pathname === '/drive/v3/files') {
      if (opts.method !== 'POST') return Response.json({ files: [...state.folders.values()] });
      const f = { ...JSON.parse(opts.body), id: 'folder' + state.folders.size, trashed: false, capabilities: { canAddChildren: true } };
      state.folders.set(f.id, f);
      return Response.json(f);
    }
    if (u.pathname === '/upload/drive/v3/files') {
      state.uploads++;
      const meta = JSON.parse(opts.body.toString().split('\r\n\r\n')[1].split('\r\n')[0]);
      assert.ok(!state.files.has(meta.id), 'a Drive id is used once');
      const file = { id: meta.id, parents: meta.parents, trashed: false, size: String(state.lastSize ?? 7), sha256Checksum: state.lastSha, capabilities: { canDownload: true } };
      state.files.set(file.id, file);
      return Response.json({ id: file.id });
    }
    const id = u.pathname.split('/').at(-1);
    if (state.folders.has(id)) return Response.json(state.folders.get(id));
    const file = state.files.get(id);
    if (!file) return Response.json({}, { status: 404 });
    state.checks++;
    return Response.json(file);
  });
  return state;
}
async function connectDrive(t) {
  const settings = { mode: 'oauth', clientId: '123456-demo.apps.googleusercontent.com', clientSecret: crypto.randomUUID() };
  const r = await call('admin/drive/settings', { driveRevision: (await cfg()).driveRevision, ...settings });
  assert.equal(r.status, 200);
  drive.saveRefreshToken(crypto.randomUUID());
  t.after(() => drive.disconnectDrive());
  const c = await cfg();
  assert.equal((await call('admin/recording-policy', { mode: 'both', days: 7, storageRevision: c.storageRevision, driveRevision: c.driveRevision })).status, 200);
}
async function settled(id) {
  for (let i = 0; i < 100; i++) {
    const r = (await call('recordings')).data.recordings.find((x) => x.id === id);
    if (r.sync !== 'pending') return r;
    await new Promise((done) => setTimeout(done, 5));
  }
  assert.fail('recording never settled');
}

test('RP-10 the same part sent twice is stored once, returns the first id and makes one Drive upload', async (t) => {
  const g = provider(t);
  await connectDrive(t);
  g.lastSize = 7; g.lastSha = sha('fixture');
  const before = records().length;
  const first = await upload(1);
  assert.equal(first.status, 200);
  const a = await first.json();
  const second = await upload(1);
  assert.equal(second.status, 200);
  const b = await second.json();
  assert.equal(b.id, a.id, 'the second send returns the stored part');
  assert.equal(b.size, a.size);
  assert.equal(b.duplicate, true);
  assert.equal(records().length, before + 1, 'one library row');
  assert.equal(files().filter((f) => f.endsWith('.webm')).length, 1, 'one file on disk');
  assert.equal(store.data.recordings[a.id].sha256, sha('fixture'));
  assert.equal(store.data.recordings[a.id].recorder, email);
  const r = await settled(a.id);
  assert.equal(r.sync, 'verified');
  assert.equal(g.uploads, 1, 'one Drive upload for the same content');
  assert.equal(g.checks, 1);
});

test('RP-10 different bytes for the same part are a conflict and never overwrite the stored file', async (t) => {
  const g = provider(t);
  await connectDrive(t);
  g.lastSize = 7; g.lastSha = sha('fixture');
  const first = await upload(2, 'fixture');
  assert.equal(first.status, 200);
  const a = await first.json();
  await settled(a.id);
  const before = { rows: records().length, files: files().length, uploads: g.uploads };
  const clash = await upload(2, 'other-bytes');
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).error, 'part-conflict');
  assert.equal(records().length, before.rows, 'no second row');
  assert.equal(files().length, before.files, 'the refused upload leaves no file');
  assert.equal(g.uploads, before.uploads, 'no second Drive job');
  assert.equal(store.data.recordings[a.id].sha256, sha('fixture'));
  assert.equal(store.data.recordings[a.id].size, 7);
});

test('RP-10 simultaneous sends of one part still leave one row, one file and one Drive upload', async (t) => {
  const g = provider(t);
  await connectDrive(t);
  g.lastSize = 9; g.lastSha = sha('parallel');
  const before = records().length;
  const beforeFiles = files().length;
  const answers = await Promise.all([upload(3, 'parallel'), upload(3, 'parallel'), upload(3, 'parallel')]);
  const bodies = await Promise.all(answers.map((r) => r.json()));
  assert.deepEqual(answers.map((r) => r.status), [200, 200, 200]);
  assert.equal(new Set(bodies.map((b) => b.id)).size, 1, 'all callers see one id');
  assert.equal(records().length, before + 1);
  assert.equal(files().length, beforeFiles + 1, 'one new file');
  await settled(bodies[0].id);
  assert.equal(g.uploads, 1);
});

test('RP-10 permission is checked on every send, including a repeat of stored content', async () => {
  const ok = await upload(4, 'fixture');
  assert.equal(ok.status, 200);
  const id = (await ok.json()).id;
  const repeat = await upload(4, 'fixture', other);
  assert.equal(repeat.status, 403, 'a non-host cannot probe stored parts');
  assert.equal(records().filter((r) => r.part === 4).length, 1);
  assert.equal(store.data.recordings[id].recorder, email);
  const adminRepeat = await upload(4, 'fixture', admin);
  assert.equal(adminRepeat.status, 200);
  assert.equal((await adminRepeat.json()).id, id);
  const hostRepeat = await upload(4, 'fixture', host);
  assert.equal(hostRepeat.status, 403, 'a host of another room is refused too');
  const bad = await upload(4, 'fixture', admin, { part: 0 });
  assert.equal(bad.status, 400);
});

test('RP-10 legacy rows and other recorders are never merged by room name or part number', async () => {
  const before = records().length;
  // No part header: legacy path, stored as its own row every time.
  for (let i = 0; i < 2; i++) {
    const legacy = await localFetch(origin + '/api/recordings?room=Physics', { method: 'POST', headers: headers(admin), body: 'old' });
    assert.equal(legacy.status, 200);
  }
  assert.equal(records().length, before + 2, 'legacy uploads are not coalesced');
  // A row that looks like this part but has no identity/hash takes no part in matching.
  const fake = { ...store.data.recordings[records().at(-1).id], id: 'legacy00000000aa', sessionId: undefined, part: undefined, recorder: undefined, sha256: undefined };
  fs.copyFileSync(path.join(dir, 'recordings', records().at(-1).id + '.webm'), path.join(dir, 'recordings', fake.id + '.webm'));
  store.data.recordings[fake.id] = fake;
  const fresh = await upload(5, 'fixture');
  assert.equal(fresh.status, 200);
  const body = await fresh.json();
  assert.notEqual(body.id, fake.id);
  assert.equal(records().filter((r) => r.part === 5).length, 1);
  // A different recorder's part 5 with the same bytes is its own part.
  const meeting = store.data.meetings[roomId];
  const previousHost = meeting.hostEmail;
  meeting.hostEmail = 'host@example.test';
  const otherHost = await upload(5, 'fixture', host);
  meeting.hostEmail = previousHost;
  assert.equal(otherHost.status, 200);
  const otherBody = await otherHost.json();
  assert.notEqual(otherBody.id, body.id);
  assert.equal(store.data.recordings[otherBody.id].recorder, 'host@example.test');
  // Sending that recorder's part 5 again is a duplicate of that part only.
  meeting.hostEmail = 'host@example.test';
  const otherAgain = await upload(5, 'fixture', host);
  meeting.hostEmail = previousHost;
  assert.equal((await otherAgain.json()).id, otherBody.id);
  delete store.data.recordings[fake.id];
});
