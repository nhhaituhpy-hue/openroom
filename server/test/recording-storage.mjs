import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recording-storage-'));
Object.assign(process.env, { DATA_DIR: dir, RECORDINGS_DIR: path.join(dir,'recordings'), DRIVE_CLIENT_SECRET: '', DRIVE_CLIENT_ID: '', DRIVE_VAULT_KEY: '', DRIVE_SERVICE_ACCOUNT: '' });
const { store } = await import('../dist/store.js');
const { handleApi } = await import('../dist/httpApi.js');
const { issueSession } = await import('../dist/auth.js');
const server = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404);res.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const origin = `http://127.0.0.1:${server.address().port}`;
const email = 'admin@example.test';
store.commitAdmin({ ...store.data.admin, configured: true, email, allowedDomains:['example.test'] });
const admin = issueSession(email,'admin');
const host = issueSession('host@example.test','host');
const localFetch = fetch;
const route = 'admin/drive/settings';
const clientId = '123456-demo.apps.googleusercontent.com';
const clientSecret = crypto.randomUUID();
const settings = { mode: 'oauth', clientId, clientSecret };
async function call(url, body, token = admin, method = body ? 'PUT' : 'GET', source = origin) {
  const r = await localFetch(`${origin}/api/${url}`, { method, redirect:'manual', headers: { origin:source,
    'content-type':'application/json', 'x-openroom':'1', cookie:`__Host-openroom=${token}` }, body: JSON.stringify(body) });
  const text = await r.text();
  assert.ok(!text.includes(clientSecret));
  return { status:r.status, data:text ? JSON.parse(text) : {}, location:r.headers.get('location') };
}
const cfg = async () => (await call('admin/config')).data;
const putDrive = async body => call(route, { driveRevision: (await cfg()).driveRevision, ...body });
const drive = await import('../dist/driveVault.js');
const storage = await import("../dist/recordingStorage.js");
const policy = 'admin/recording-policy';
async function change(mode, days = 7) {
  const {storageRevision,driveRevision} = await cfg();
  return call(policy,{mode,days,storageRevision,driveRevision});
}

async function connect(t) {
  assert.equal((await putDrive(settings)).status,200);
  drive.saveRefreshToken(crypto.randomUUID());
  t.after(() => drive.disconnectDrive());
}
const local = id => path.join(dir,'recordings',id+'.webm');
async function record() {
  const r = await call('recordings?room=Class&day=2026-03-15&filename=part.webm','fixture',host,'POST');
  assert.equal(r.status,200);
  return r.data.id;
}
const row = async id => (await call('recordings')).data.recordings.find(r=>r.id===id);

test('connected default keeps both; explicit server never requests Drive or backfills legacy exports', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => { throw Error('unexpected request'); });
  await connect(t);
  assert.deepEqual((await cfg()).storagePolicy,{mode:'both',days:7});
  assert.equal((await change('server')).status,200);
  const id = await record();
  const expected = {id,roomName:'Class',fileName:'part.webm',size:9,uploadedAt:store.data.recordings[id].uploadedAt,
    local:true,sync:'server',retryable:false};
  assert.deepEqual(await row(id),expected);
  assert.equal((await change('drive')).status,200);
  assert.deepEqual(await row(id),expected);
  store.data.recordings.legacy = {...store.data.recordings[id],id:'legacy',driveId:'legacyFile',internal:'hidden'};
  fs.copyFileSync(local(id),local('legacy'));
  assert.deepEqual(await row('legacy'),{...expected,id:'legacy',driveId:'legacyFile',sync:'unverified'});
  assert.equal(fetch.mock.callCount(),0);
  delete store.data.storage;
});

test('policy uses both current revisions, is admin-only, strict and persists separately from admin config', async t => {
  const {storagePolicy,storageRevision,driveRevision,driveConnected} = await cfg();
  assert.deepEqual(storagePolicy,{mode:'server',days:7});
  assert.equal(driveConnected,false);
  assert.ok(storageRevision);
  const update = {mode:'server',days:3,storageRevision,driveRevision};
  assert.equal((await call(policy,update,host)).status,401);
  assert.equal((await call(policy,update,admin,'PUT','https://other.test')).status,403);
  for (const bad of [{days:2},{days:'3'},{mode:'other'},{extra:1},{storageRevision:null},{driveRevision:undefined}]) {
    assert.equal((await call(policy,{...update,...bad})).data.error,'invalid-policy');
  }
  for (const mode of ['drive','temporary','both']) assert.equal((await change(mode)).data.error,'drive-required');
  assert.equal((await call(policy,{...update,driveRevision:'old'})).data.error,'stale-policy');
  const fail = t.mock.method(store,'save',()=>{throw Error('disk full')});
  assert.equal((await call(policy,update)).data.error,'storage-unavailable');
  fail.mock.restore();
  const saved = (await call(policy,update)).data;
  assert.deepEqual(saved,{ok:true,storagePolicy:{mode:'server',days:3},storageRevision:saved.storageRevision,driveRevision,driveConnected:false});
  assert.notEqual(saved.storageRevision,storageRevision);
  assert.equal((await call(policy,update)).data.error,'stale-policy');
  assert.equal((await call('admin/config',{allowedDomains:['example.test']})).status,200);
  const list = (await call('recordings')).data;
  assert.deepEqual(list.storagePolicy,saved.storagePolicy);
  assert.equal(list.storageRevision,saved.storageRevision);
  assert.equal(list.driveConnected,false);
  const restarted = (await import('../dist/store.js?fresh')).store;
  assert.deepEqual(restarted.data.storage,{policy:saved.storagePolicy,revision:saved.storageRevision});
});

function provider(t) {
  const state = {files:new Map(), folders:new Map(), checks:0, uploads:0, ids:0};
  t.mock.method(globalThis,'fetch',async (input,opts={}) => {
    const u = new URL(input);
    assert.equal(opts.redirect,'error');
    if (u.href==='https://oauth2.googleapis.com/token') {
      if (state.revoked) return Response.json({}, {status:401});
      return Response.json({access_token:'access'});
    }
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.equal(opts.headers.authorization,'Bearer access');
    if (u.pathname==='/drive/v3/files/generateIds') return Response.json({ids:['clip'+(++state.ids)]});
    assert.equal(u.searchParams.get('supportsAllDrives'),'true');
    if (u.pathname==='/drive/v3/files') {
      if (opts.method!=='POST') return Response.json({files:[...state.folders.values()]});
      const f = {...JSON.parse(opts.body),id:'folder'+state.folders.size,trashed:false,capabilities:{canAddChildren:true}};
      if (state.moveRoom && f.appProperties.openroom==='room') f.parents=['foreign'];
      state.folders.set(f.id,f);
      return Response.json(f);
    }
    if (u.pathname==='/upload/drive/v3/files') {
      state.uploads++;
      const {id,parents} = JSON.parse(opts.body.toString().split('\r\n\r\n')[1].split('\r\n')[0]);
      assert.ok(id);
      assert.ok(!state.files.has(id));
      const sha256Checksum = crypto.createHash('sha256').update(JSON.stringify('fixture')).digest('hex');
      const file = {id,parents,trashed:false,size:'9',sha256Checksum,capabilities:{canDownload:true}};
      state.files.set(id,file);
      if (state.upload) await state.upload(file);
      return Response.json({id});
    }
    const id = u.pathname.split('/').at(-1);
    if (state.folders.has(id)) return Response.json(state.folders.get(id));
    const file = state.files.get(id);
    if (!file) return Response.json({},{status:404});
    for (const key of ['id','size','parents','trashed','sha256Checksum','capabilities(canDownload)']) {
      assert.ok(u.searchParams.get('fields').includes(key));
    }
    state.checks++;
    if (state.check) await state.check(file);
    return Response.json({...file,...state.override});
  });
  return state;
}
async function settled(id) {
  for (let i=0;i<100;i++) {
    const r = await row(id);
    if (r.sync!=='pending') return r;
    await new Promise(r=>setTimeout(r,5));
  }
  assert.fail('recording never settled');
}

test('both verifies a separate metadata GET of the allocated id and returns only public fields', async t => {
  const g = provider(t);
  await connect(t);
  assert.equal((await change('both')).status,200);
  const id = await record();
  const r = await settled(id);
  assert.equal(r.sync,'verified');
  assert.ok(r.verifiedAt>=r.uploadedAt);
  assert.deepEqual(r,{id,roomName:'Class',fileName:'part.webm',size:9,uploadedAt:r.uploadedAt,
    local:true,sync:'verified',retryable:false,driveFolderId:'folder2',driveId:'clip1',verifiedAt:r.verifiedAt});
  assert.equal(g.checks,1);
  assert.equal(g.uploads,1);
  assert.equal(g.folders.get('folder1').name,'2026-03-15');
  assert.ok(fs.existsSync(local(id)));
});

test('reconnecting the same OAuth token while checking cannot verify or reroute the old part', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  g.check = async () => {
    const same = drive.readRefreshToken();
    const {driveRevision} = await cfg();
    assert.equal((await call('admin/drive/oauth',{driveRevision},admin,'DELETE')).status,200);
    drive.saveRefreshToken(same);
  };
  const id = await record();
  const r = await settled(id);
  assert.equal(r.sync,'blocked');
  assert.equal(r.retryable,false);
  assert.equal(g.checks,1);
  assert.ok(fs.existsSync(local(id)));
  assert.equal((await cfg()).driveRoot,undefined);
});

const retry = (id,token=admin,source=origin) => call(`recordings/${id}/retry`,{},token,'POST',source);
test('lost upload response: durable id, backoff, admin-only single retry and reconciliation without another upload', async t => {
  const g = provider(t);
  await connect(t);
  await change('both');
  g.upload = () => { throw Error('lost reply'); };
  const id = await record();
  const failed = await settled(id);
  assert.equal(failed.sync,'failed');
  assert.equal(failed.retryable,true);
  assert.equal(failed.driveId,undefined);
  const job = JSON.parse(fs.readFileSync(path.join(dir,'openroom.json'))).recordings[id].export;
  assert.equal(job.allocatedId,'clip1');
  assert.ok(job.nextAttempt>Date.now());
  assert.equal((await retry(id,host)).status,401);
  assert.equal((await retry(id,admin,'https://other.test')).status,403);
  assert.equal((await retry('unknown')).status,404);
  const {promise,resolve} = Promise.withResolvers();
  g.check = () => promise;
  try {
    assert.equal((await retry(id)).status,200);
    assert.equal((await row(id)).sync,'pending');
    assert.equal((await retry(id)).status,409);
  } finally { resolve(); }
  assert.equal((await settled(id)).sync,'verified');
  assert.equal((await retry(id)).status,409);
  assert.equal(g.uploads,1);
  assert.equal(g.ids,1);
});

test('drive persists verification before unlink, keeps its row and blocks stale DELETE', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  const unlink = fs.unlinkSync;
  let persisted;
  const watch = t.mock.method(fs,'unlinkSync',file => {
    persisted = JSON.parse(fs.readFileSync(path.join(dir,'openroom.json'))).recordings[path.basename(file,'.webm')];
    unlink(file);
  });
  const id = await record();
  const r = await settled(id);
  watch.mock.restore();
  assert.equal(r.sync,'verified');
  assert.equal(r.local,false);
  assert.equal(persisted.driveId,r.driveId);
  assert.equal(persisted.export.folderId,r.driveFolderId);
  assert.equal(persisted.export.verifiedAt,r.verifiedAt);
  assert.equal((await call(`recordings/${id}`,undefined,admin,'DELETE')).status,409);
  assert.deepEqual(await row(id),r);
  assert.equal(g.checks,1);
});

test('metadata mismatch, missing fields, changed local bytes or failed verification persistence never remove local', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  for (g.override of [{id:'other'}, {size:'09'}, {size:9}, {parents:['wrong']}, {parents:[]},
    {trashed:true},{trashed:undefined},{capabilities:{canDownload:false}}, {capabilities:undefined},
    {sha256Checksum:'0'.repeat(64)},{sha256Checksum:undefined}]) {
    const id = await record();
    const r = await settled(id);
    assert.equal(r.sync,'unverified');
    assert.equal(r.local,true);
    assert.equal(r.retryable,true);
    assert.equal(r.verifiedAt,undefined);
    assert.equal(await storage.verifyDriveCopy(store.data.recordings[id]),false);
  }
  g.override = {};
  let fault;
  g.check = () => {
    fault = t.mock.method(store,'save',() => { throw Error('cannot persist'); }, {times:1});
  };
  const id = await record();
  assert.equal((await settled(id)).sync,'unverified');
  fault.mock.restore();
  assert.equal((await row(id)).local,true);
  g.check = () => {
    const newest = Object.values(store.data.recordings).at(-1);
    fs.writeFileSync(local(newest.id),'different');
  };
  const replaced = await record();
  assert.equal((await settled(replaced)).local,true);
  assert.equal(fs.readFileSync(local(replaced),'utf8'),'different');
});

test('temporary rechecks only when due; revoked access or changed copy defers deletion with backoff', async t => {
  const g = provider(t);
  await connect(t);
  await change('temporary',3);
  const id = await record();
  const r = await settled(id);
  assert.equal(r.sync,'verified');
  assert.equal(r.cleanupAt,r.verifiedAt+3*86400000);
  assert.equal(r.local,true);
  let now = r.cleanupAt-1;
  t.mock.method(Date,'now',()=>now);
  await storage.sweepRecordings();
  assert.equal(g.checks,1);
  g.revoked = true;
  now++;
  await storage.sweepRecordings();
  const job = () => store.data.recordings[id].export;
  assert.equal(job().state,'unverified');
  assert.ok(fs.existsSync(local(id)));
  assert.ok(job().nextAttempt>now);
  g.revoked = false;
  await storage.sweepRecordings();
  assert.equal(g.checks,1);
  now = job().nextAttempt;
  g.override = {trashed:true};
  await storage.sweepRecordings();
  assert.equal(g.checks,2);
  assert.ok(fs.existsSync(local(id)));
  now = job().nextAttempt;
  g.override = {};
  await storage.sweepRecordings();
  assert.equal(g.checks,3);
  assert.equal(fs.existsSync(local(id)),false);
  assert.equal(job().state,'verified');
  await storage.sweepRecordings();
  assert.equal(g.uploads,1);
  assert.equal(g.checks,3);
});

test('fresh process starts the worker, respects persisted backoff, reconciles lost reply only at original destination', async t => {
  const {spawnSync} = await import('node:child_process');
  const g = provider(t);
  await connect(t);
  await change('both');
  g.upload = () => { throw Error('lost reply'); };
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  const {nextAttempt} = store.data.recordings[id].export;
  function boot(now,expected) {
    const result = spawnSync(process.execPath,['--input-type=module','-e',`
      import assert from 'node:assert/strict';
      import {store} from './dist/store.js';
      import * as api from './dist/httpApi.js';
      let lookups = 0;
      globalThis.fetch = async input => {
        const u = new URL(input);
        if (u.href==='https://oauth2.googleapis.com/token') return Response.json({access_token:'access'});
        assert.equal(u.pathname,'/drive/v3/files/clip1');
        lookups++;
        return Response.json(${JSON.stringify(g.files.get('clip1'))});
      };
      Date.now = () => ${now};
      assert.equal(typeof api.startRecordingWorker,'function');
      await api.startRecordingWorker();
      assert.equal(store.data.recordings['${id}'].export.state,'${expected}');
      assert.equal(lookups,${expected==='verified'?2:0});
    `], {encoding:'utf8',cwd:new URL('..',import.meta.url),timeout:5000});
    assert.equal(result.status,0,result.stderr);
  }
  boot(nextAttempt-1,'failed');
  boot(nextAttempt,'verified');
  const {driveRevision} = await cfg();
  assert.equal((await call('admin/drive/folder',{mode:'existing',id:'folder0',driveRevision})).status,200);
  store.save(); // Restore the failed job under a new explicit destination generation.
  boot(nextAttempt,'failed');
  assert.equal((await row(id)).sync,'blocked');
  assert.equal((await retry(id)).status,409);
});

test('a policy or destination change while receiving browser bytes cannot opt in a prior part', async t => {
  const g = provider(t);
  await connect(t);
  await change('both');
  async function uploadDuring(mutate) {
    const firstByte = Promise.withResolvers();
    const open = fs.createWriteStream;
    const spy = t.mock.method(fs,'createWriteStream',(...args) => {
      const stream = open(...args);
      firstByte.resolve();
      return stream;
    });
    async function* body() {
      yield '"fix';
      await firstByte.promise;
      await mutate();
      yield 'ture"';
    }
    const response = await localFetch(`${origin}/api/recordings`, {method:'POST',duplex:'half',body:body(),
      headers:{origin,'x-openroom':'1',cookie:`__Host-openroom=${host}`}});
    spy.mock.restore();
    assert.equal(response.status,200);
    return settled((await response.json()).id);
  }
  const earlier = await uploadDuring(()=>change('drive'));
  assert.equal(earlier.local,true);
  const count = g.uploads;
  const switched = await uploadDuring(async()=>{
    assert.equal((await call('admin/drive/folder',{mode:'create',name:'Replacement',driveRevision:(await cfg()).driveRevision})).status,200);
  });
  assert.equal(switched.local,true);
  assert.equal(switched.sync,'blocked');
  assert.equal(g.uploads,count);
});

test('a durable retry cannot export changed local bytes or invent a second ID from incomplete metadata', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  g.revoked = true;
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  fs.writeFileSync(local(id),'different');
  g.revoked = false;
  assert.equal((await retry(id)).status,200);
  assert.equal((await settled(id)).local,true);
  assert.equal(g.uploads,0);
  assert.equal(g.ids,0);
  const other = await record();
  const verified = await settled(other);
  assert.equal(verified.sync,'verified');
  fs.writeFileSync(local(other),JSON.stringify('fixture'));
  delete store.data.recordings[other].export.allocatedId;
  await storage.sweepRecordings();
  assert.equal(g.uploads,1);
  assert.equal(g.ids,1);
  assert.ok(fs.existsSync(local(other)));
});

test('only an intact temporary schedule can authorize removal; changing away and back cancels it', async t => {
  const g = provider(t);
  await connect(t);
  await change('temporary',7);
  const id = await record();
  const r = await settled(id);
  const job = store.data.recordings[id].export;
  job.cleanupAt = r.verifiedAt-1000;
  await storage.sweepRecordings();
  assert.ok(fs.existsSync(local(id)));
  assert.equal(g.checks,1);
  job.cleanupAt = r.cleanupAt;
  await change('both');
  await change('temporary',7);
  assert.equal((await row(id)).cleanupAt,undefined);
  t.mock.method(Date,'now',()=>r.cleanupAt+1);
  await storage.sweepRecordings();
  assert.ok(fs.existsSync(local(id)));
  assert.equal(g.checks,1);
});

test('service-account verification and policy changes never authorize an old local cleanup', async t => {
  const g = provider(t);
  const {privateKey} = crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const serviceAccount = JSON.stringify({type:'service_account',client_email:'fixture@example.iam.gserviceaccount.com',
    private_key:privateKey.export({type:'pkcs8',format:'pem'})});
  const mode = 'service-account';
  assert.equal((await putDrive({mode,serviceAccount,folderId:'Shared'})).status,200);
  assert.equal((await change('drive')).status,200);
  g.check = async () => { assert.equal((await change('both')).status,200); };
  const first = await record();
  const earlier = await settled(first);
  assert.equal(earlier.driveFolderId,'Shared');
  assert.equal(earlier.local,true);
  assert.equal(earlier.sync,'verified');
  g.check = null;
  assert.ok(await storage.verifyDriveCopy(store.data.recordings[first]));
  assert.equal(await storage.driveAccessToken(),'access');
  await change('drive');
  const second = await record();
  assert.equal((await settled(second)).local,false);
  g.check = async () => { await putDrive({mode,folderId:'Other'}); };
  const third = await record();
  const changed = await settled(third);
  assert.equal(changed.local,true);
  assert.equal(changed.sync,'blocked');
  await putDrive({mode,folderId:'Shared'});
  assert.equal((await retry(third)).status,409);
  assert.equal(await storage.verifyDriveCopy(store.data.recordings[first]),false);
  assert.equal(g.folders.size,0);
  await storage.sweepRecordings();
  assert.ok(fs.existsSync(local(first)));
  assert.ok(fs.existsSync(local(third)));
  assert.equal(g.uploads,3);
});

test('a wrong folder parent returned by Drive cannot redirect an OAuth export', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  g.moveRoom = true;
  const id = await record();
  const r = await settled(id);
  assert.equal(r.local,true);
  assert.equal(g.uploads,0);
  assert.equal(r.sync,'failed');
});

test('the store directory must be flushed after metadata rename and before unlink', async t => {
  const g = provider(t);
  await connect(t);
  await change('drive');
  const fsync = fs.fsyncSync;
  let fail;
  g.check = () => {
    fail = t.mock.method(fs,'fsyncSync',fd => {
      if (fs.fstatSync(fd).isDirectory()) throw Error('cannot flush directory');
      fsync(fd);
    });
  };
  const id = await record();
  const r = await settled(id);
  fail.mock.restore();
  assert.equal(r.local,true);
  assert.equal(r.sync,'unverified');
  assert.equal(r.retryable,true);
});

test('environment service export stays blocked after intervening OAuth grant and disconnect', async t => {
  const {config} = await import('../dist/config.js');
  const g = provider(t);
  const vault = path.join(dir,'drive-settings.vault');
  fs.rmSync(vault,{force:true});
  const {privateKey} = crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  Object.assign(config,{driveClientId:clientId,driveClientSecret:clientSecret,driveVaultKey:crypto.randomBytes(32).toString('hex'),
    driveServiceAccount:JSON.stringify({client_email:'upload@example.iam.gserviceaccount.com',private_key:privateKey.export({type:'pkcs8',format:'pem'})})});
  t.after(()=>Object.assign(config,{driveClientId:'',driveClientSecret:'',driveVaultKey:'',driveServiceAccount:''}));
  assert.equal((await putDrive({mode:'service-account',folderId:'Shared'})).status,200);
  await change('both');
  g.revoked = true;
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  drive.saveRefreshToken(crypto.randomUUID());
  const {driveRevision} = await cfg();
  assert.equal((await call('admin/drive/oauth',{driveRevision},admin,'DELETE')).status,200);
  assert.equal((await row(id)).sync,'blocked');
  assert.equal((await retry(id)).status,409);
});

test('an active automatic retry reports pending and cannot race a manual retry', async t => {
  const g = provider(t);
  await connect(t);
  await change('both');
  g.revoked = true;
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  const due = store.data.recordings[id].export.nextAttempt;
  t.mock.method(Date,'now',()=>due);
  g.revoked = false;
  const held = Promise.withResolvers();
  g.check = () => held.promise;
  const work = storage.sweepRecordings();
  try {
    assert.equal((await row(id)).sync,'pending');
    assert.equal((await retry(id)).status,409);
  } finally { held.resolve(); await work; }
  assert.equal((await row(id)).sync,'verified');
  assert.equal(g.uploads,1);
});

test('an ambiguous pre-commit failure retries the exact allocated id and parent after a 404', async t => {
  const g = provider(t);
  await connect(t);
  await change('both');
  g.upload = file => { g.files.delete(file.id); throw Error('not committed'); };
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  const first = store.data.recordings[id].export;
  g.upload = null;
  assert.equal((await retry(id)).status,200);
  const r = await settled(id);
  assert.equal(r.sync,'verified');
  assert.equal(r.driveId,first.allocatedId);
  assert.equal(r.driveFolderId,first.folderId);
  assert.equal(g.ids,1);
  assert.equal(g.files.size,1);
});

test('listing a backlog reads the encrypted destination once, not once per job', async t => {
  const g = provider(t);
  await connect(t);
  await change('both');
  g.revoked = true;
  const id = await record();
  assert.equal((await settled(id)).sync,'failed');
  const open = fs.openSync;
  let reads = 0;
  const spy = t.mock.method(fs,'openSync',(file,...args) => {
    if (file===path.join(dir,'drive-settings.vault')) reads++;
    return open(file,...args);
  });
  await row(id);
  const first = reads;
  for (let n=0;n<15;n++) {
    const key = `backlog${n}`;
    store.data.recordings[key] = {...store.data.recordings[id],id:key};
    fs.copyFileSync(local(id),local(key));
  }
  reads = 0;
  assert.equal((await row(id)).sync,'failed');
  spy.mock.restore();
  assert.equal(reads,first);
  assert.equal(reads,1);
});
