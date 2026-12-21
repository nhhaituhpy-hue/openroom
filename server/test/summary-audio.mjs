import assert from 'node:assert/strict';
import { ChildProcess, spawnSync, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-audio-'));
after(() => fs.rmSync(dir, {recursive:true, force:true}));
Object.assign(process.env, { DATA_DIR:dir, RECORDINGS_DIR:dir, DRIVE_CLIENT_ID:'', DRIVE_CLIENT_SECRET:'',
  DRIVE_VAULT_KEY:'', DRIVE_SERVICE_ACCOUNT:'' });
const { store } = await import('../dist/store.js');
const { extractAudio } = await import('../dist/summaryAudio.js');
const { applyDriveSettings, saveRefreshToken, disconnectDrive, saveDriveRoot } = await import('../dist/driveVault.js');
const { recordingIntent } = await import('../dist/recordingStorage.js');
const tools = ['ffmpeg','ffprobe','/usr/bin/prlimit'].filter(bin => spawnSync(bin,['-version']).error?.code === 'ENOENT');
const media = {skip:tools.length ? `missing ${tools.join(', ')}` : false};
const run = (bin, args, input) => execFileSync(bin, ['-v','error', ...args], {input, timeout:20000, stdio:['pipe','pipe','pipe']});
const webm = (sound = 'sine=frequency=500:sample_rate=48000') => run('ffmpeg', [
  '-f','lavfi','-i','color=s=64x64:r=10', ...(sound ? ['-f','lavfi','-i',sound,'-c:a','libopus','-ac','2'] : []),
  '-t','0.5','-c:v','libvpx','-threads','1','-f','webm','pipe:1',
]);
function register(data) {
  const id = randomBytes(8).toString('hex');
  const record = {id, roomName:'Fixture', fileName:'ignored.webm', uploadedAt:Date.now(), durationMs:1, size:data.length};
  store.data.recordings[id] = record;
  return record;
}
const local = record => path.join(dir, `${record.id}.webm`);
function save(data) {
  const record = register(data);
  fs.writeFileSync(local(record),data,{mode:0o600});
  return record;
}
const extract = (record, ms = 1000, signal = new AbortController().signal) => extractAudio(record, ms, signal, () => {});

test('WebM video + stereo Opus yields only headerless 16 kHz signed mono PCM', media, async () => {
  const input = webm();
  const record = save(input);
  const {audio, durationMs} = await extract(record,500);
  assert.ok(audio instanceof Uint8Array);
  assert.equal(durationMs,500);
  assert.equal(audio.byteLength,16000);
  const probe = JSON.parse(run('ffprobe',['-f','s16le','-sample_rate','16000','-show_streams','-of','json','pipe:0'], audio));
  assert.deepEqual(probe.streams.map(s => [s.codec_type,s.codec_name,s.sample_rate,s.channels]), [['audio','pcm_s16le','16000',1]]);
  const reference = run('ffmpeg',['-i','pipe:0','-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'], input);
  assert.ok(reference.equals(audio));
  assert.ok(audio.some(byte => byte !== 0));
  assert.ok(fs.readFileSync(local(record)).equals(input));
});

test('duration is charged by actual output, never truncated or taken from browser metadata', media, async () => {
  const record = save(webm());
  await assert.rejects(extract(record,499), {message:'duration'});
  for (const budget of [0,-1,NaN,Infinity]) await assert.rejects(extract(record,budget), {message:'duration'});
  const long = save(run('ffmpeg',['-f','lavfi','-i','anullsrc=r=16000:cl=mono','-t','601','-c:a','libopus','-f','webm','pipe:1']));
  await assert.rejects(extract(long,900000), {message:'duration'});
});

test('silence is valid PCM; video-only, malformed and non-WebM data fail closed', media, async () => {
  const {audio} = await extract(save(webm('anullsrc=r=48000:cl=stereo')));
  assert.ok(audio.length && audio.every(b => b === 0));
  for (const data of [webm(null), Buffer.alloc(512000), run('ffmpeg',['-f','lavfi','-i','sine','-t','0.1','-f','wav','pipe:1'])]) {
    await assert.rejects(extract(save(data)), {message:'audio'});
  }
});

test('rejects missing, oversized, substituted and non-private sources without any network request', async t => {
  const net = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
  const record = register(Buffer.from('test'));
  const deny = r => assert.rejects(extract(r), {message:'source'});
  await deny(record);
  const original = save(Buffer.from('test'));
  await deny({...original});
  fs.symlinkSync(local(original),local(record));
  await deny(record);
  fs.unlinkSync(local(record));
  fs.linkSync(local(original),local(record));
  await deny(record);
  fs.unlinkSync(local(record));
  fs.mkdirSync(local(record));
  await deny(record);
  const invalid = {...record,id:'../outside'};
  store.data.recordings[invalid.id] = invalid;
  await deny(invalid);
  fs.chmodSync(local(original),0o000);
  await deny(original);
  fs.chmodSync(local(original),0o600);
  original.size++;
  await deny(original);
  original.size = 32 * 1024 * 1024 + 1;
  fs.truncateSync(local(original),original.size);
  await deny(original);
  original.size = 4;
  fs.truncateSync(local(original),original.size);
  original.export = {sha256:'0'.repeat(64)};
  await deny(original);
  assert.equal(net.mock.callCount(),0);
});

test('cancellation wins even when the source is missing', async () => {
  const signal = AbortSignal.abort(new Error('private reason'));
  await assert.rejects(extract(register(Buffer.from('test')),1000,signal), {message:'timeout'});
});

function driveFixture(t, data) {
  assert.equal(applyDriveSettings({mode:'oauth',clientId:'123-fixture.apps.googleusercontent.com',clientSecret:'test-only'}),undefined);
  saveRefreshToken('fixture');
  t.after(() => disconnectDrive());
  const record = register(data);
  record.driveId = 'clip_1';
  const sha256 = createHash('sha256').update(data).digest('hex');
  record.export = {...recordingIntent(), day:'2026-01-01', sha256, state:'verified', verifiedAt:Date.now(),
    allocatedId:record.driveId, folderId:'folder'};
  const metadata = {id:record.driveId, size:String(data.length), trashed:false, parents:['folder'],
    capabilities:{canDownload:true},sha256Checksum:sha256};
  const source = {record, metadata, info:() => Response.json(metadata), download:() => new Response(data), calls:[]};
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    assert.equal(opts.redirect,'error');
    assert.ok(opts.signal instanceof AbortSignal);
    if (url === 'https://oauth2.googleapis.com/token') {
      source.calls.push('token');
      return source.token ? source.token() : Response.json({access_token:'access'});
    }
    const u = new URL(url);
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.equal(u.pathname,'/drive/v3/files/clip_1');
    assert.equal(u.searchParams.get('supportsAllDrives'),'true');
    assert.equal(opts.headers.authorization, 'Bearer access');
    if (u.searchParams.get('alt') === 'media') {
      source.calls.push('download');
      return source.download(opts.signal);
    }
    assert.match(u.searchParams.get('fields'),/sha256Checksum/);
    source.calls.push('info');
    return source.info();
  });
  return source;
}

test('verified Drive-only WebM decodes like local and does not recreate a local file', media, async t => {
  const input = webm();
  const source = driveFixture(t,input);
  const {record,calls} = source;
  const remote = await extract(record);
  assert.deepEqual(calls,['token','info','download']);
  assert.equal(fs.existsSync(local(record)),false);
  fs.writeFileSync(local(record),input,{mode:0o600});
  const cached = await extract(record);
  assert.ok(Buffer.from(remote.audio).equals(cached.audio));
  assert.deepEqual(calls,['token','info','download']);
});

test('server-only policy still reads a previously verified Drive copy without enabling export', media, async t => {
  const {record,calls} = driveFixture(t,webm());
  const previous = store.data.storage;
  t.after(() => { store.data.storage = previous; });
  store.data.storage = {policy:{mode:'server',days:7},revision:'new-policy'};
  assert.equal(recordingIntent(),undefined);
  assert.equal((await extract(record)).durationMs,500);
  assert.deepEqual(calls,['token','info','download']);
  saveDriveRoot({id:'other',name:'Other'});
  await assert.rejects(extract(record),{message:'source'});
  assert.deepEqual(calls,['token','info','download']);
  assert.equal(recordingIntent(),undefined);
});

test('Drive requires current verified export and fresh matching permissions, digest, folder, size and ID', async t => {
  const source = driveFixture(t, Buffer.from('test'));
  const {record, metadata, calls} = source;
  const deny = () => assert.rejects(extract(record),{message:'source'});
  const job = record.export;
  for (const patch of [{state:'unverified'}, {destination:'stale'}, {allocatedId:'other'}, {sha256:''}, {folderId:undefined}]) {
    record.export = {...job,...patch};
    await deny();
  }
  record.export = job;
  record.driveId = 'https://example.invalid';
  await deny();
  record.driveId = job.allocatedId;
  assert.deepEqual(calls,[]);
  for (const patch of [{id:'wrong'}, {size:'5'}, {sha256Checksum:'bad'}, {parents:['different']},
    {trashed:true}, {capabilities:{canDownload:false}}, {capabilities:{}}]) {
    source.info = () => Response.json({...metadata,...patch});
    await deny();
    assert.deepEqual(calls.splice(0),['token','info']);
  }
  source.info = () => new Response(' '.repeat(65536) + JSON.stringify(metadata));
  await deny();
  assert.deepEqual(calls.splice(0),['token','info']);
  source.info = () => { saveDriveRoot({id:'other',name:'Other'}); return Response.json(metadata); };
  await deny();
  assert.deepEqual(calls,['token','info']);
});

test('Drive transfer rejects incomplete, overlong, replaced and denied bytes before decoding', async t => {
  const source = driveFixture(t, Buffer.from('test'));
  for (const [body,options] of [['abc'], ['abcde'], ['abcd'], ['test',{status:403}], ['test',{headers:{'content-length':'8'}}]]) {
    source.download = () => new Response(body,options);
    await assert.rejects(extract(source.record),{message:'source'});
    assert.deepEqual(source.calls.splice(0),['token','info','download']);
  }
  source.download = () => { delete store.data.recordings[source.record.id]; return new Response('test'); };
  await assert.rejects(extract(source.record),{message:'source'});
});

test('abort during a pending Drive read stops the stream and hides private errors', {timeout:3000}, async t => {
  const source = driveFixture(t,Buffer.from('test'));
  const controller = new AbortController();
  let cancelled = false;
  source.download = () => new Response(new ReadableStream({
    start(c) { c.enqueue(Buffer.from('te')); setImmediate(() => controller.abort(new Error('private reason'))); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(extract(source.record,1000,controller.signal),{message:'timeout'});
  assert.equal(cancelled,true);
});

test('an in-flight Drive download fails closed when the registry entry is revoked', {timeout:3000}, async t => {
  const source = driveFixture(t,Buffer.from('test'));
  let cancelled = false;
  source.download = () => new Response(new ReadableStream({
    start(c) {
      delete store.data.recordings[source.record.id];
      c.enqueue(Buffer.from('te'));
    },
    cancel() { cancelled = true; },
  }));
  const controller = new AbortController();
  const stop = setTimeout(() => controller.abort(),1000);
  t.after(() => clearTimeout(stop));
  await assert.rejects(extract(source.record,1000,controller.signal),{message:'source'});
  assert.equal(cancelled,true);
});

test('aborting a running decoder forcibly stops it, without exposing server secrets', media, async t => {
  const record = save(webm());
  const controller = new AbortController();
  const spawn = ChildProcess.prototype.spawn;
  let exit, inherited;
  t.mock.method(ChildProcess.prototype,'spawn',function (options) {
    inherited = options.envPairs.some(item => item.startsWith('DATA_DIR='));
    const result = spawn.call(this,options);
    exit = new Promise(resolve => this.once('exit',(_,signal) => resolve(signal)));
    this.once('spawn', () => controller.abort(new Error('private reason')));
    return result;
  });
  await assert.rejects(extract(record,1000,controller.signal),{message:'timeout'});
  assert.equal(inherited,false);
  assert.equal(await exit,'SIGKILL');
});

test('revocation during local lookup prevents even the Drive token request', async t => {
  const {record,calls} = driveFixture(t,Buffer.from('test'));
  let active = true;
  const pending = extractAudio(record,1000,new AbortController().signal,() => {
    if (!active) throw new Error('stale');
  });
  active = false;
  await assert.rejects(pending);
  assert.deepEqual(calls,[]);
});

test('Drive authorization timeout and cancellation stop before metadata', async t => {
  const source = driveFixture(t,Buffer.from('test'));
  source.token = () => { throw new DOMException('provider detail','TimeoutError'); };
  await assert.rejects(extract(source.record),{message:'timeout'});
  const controller = new AbortController();
  source.token = () => new Promise(resolve => {
    controller.abort();
    setImmediate(() => resolve(Response.json({access_token:'late'})));
  });
  await assert.rejects(extract(source.record,1000,controller.signal),{message:'timeout'});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(source.calls,['token','token']);
});
