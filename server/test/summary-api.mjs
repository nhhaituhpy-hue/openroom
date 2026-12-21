import {after, test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';
import http from 'node:http';

const dir = mkdtempSync(path.join(os.tmpdir(),'summary-api-'));
process.env.DATA_DIR = dir;
process.env.RECORDINGS_DIR = path.join(dir,'recordings');
mkdirSync(process.env.RECORDINGS_DIR);
Object.assign(process.env,{DRIVE_CLIENT_ID:'',DRIVE_CLIENT_SECRET:'',DRIVE_VAULT_KEY:'',DRIVE_SERVICE_ACCOUNT:''});
const {applyDriveSettings,saveRefreshToken,disconnectDrive} = await import('../dist/driveVault.js');
const {recordingIntent} = await import('../dist/recordingStorage.js');
const {store} = await import('../dist/store.js');
const {issueSession} = await import('../dist/auth.js');
const {handleApi} = await import('../dist/httpApi.js');
const srv = http.createServer(async(req,res)=>{
  if (!await handleApi(req,res,{})) {res.writeHead(404);res.end();}
});
await new Promise(done=>srv.listen(0,'127.0.0.1',done));
after(()=>{srv.close(); rmSync(dir,{recursive:true,force:true});});
const origin = `http://127.0.0.1:${srv.address().port}`;
const email = 'admin@example.test';
store.commitAdmin({...store.data.admin,email,configured:true,allowedDomains:['example.test']});
const admin = issueSession(email,'admin'), host = issueSession('guest@example.test','host');
const key = 'sk-'+randomUUID();
const request = fetch;
let uploads=0, completions=0;
globalThis.fetch = async(url,opts)=>{
  assert.ok(opts.headers.authorization === 'Bearer '+key);
  if (url === 'https://api.openai.com/v1/audio/transcriptions') {
    const b = Buffer.from(await opts.body.get('file').arrayBuffer());
    assert.equal(b.toString('ascii',0,4),'RIFF');
    assert.equal(b.readUInt16LE(22),1);
    assert.equal(b.readUInt32LE(24),16000);
    assert.equal(b.length,b.readUInt32LE(40)+44);
    uploads++;
    return Response.json({text:`Test audio ${uploads}`});
  }
  assert.equal(url,'https://api.openai.com/v1/responses');
  const data = JSON.parse(opts.body);
  assert.equal(data.store,false);
  assert.match(data.input,/Test audio 1[\s\S]*Test audio 2/);
  completions++;
  return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Test minutes'}]}]});
};
const id='1234567890abcd01', second='1234567890abcd02', roomId='1234567890abcdef', sessionId=roomId+':'+randomUUID();
const route='/api/admin/summaries/'+id;
async function call(method='GET',body,token=admin,url=route,headers={}) {
  const res=await request(origin+url,{method,body:JSON.stringify(body), headers:{origin,'x-openroom':'1',
    'content-type':'application/json',cookie:`__Host-openroom=${token}`,...headers}});
  const text=await res.text();
  assert.ok(!text.includes(key));
  return {status:res.status,data:text && res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : null};
}
const record=(id,part,size)=>({id,part,size,durationMs:1000,sessionId,fileName:id+'.webm',roomName:'Test',uploadedAt:Date.now()});
store.data.recordings[second]=record(second,2,60);
store.data.recordings[id]=record(id,1,60);
test('only a current admin can view, request or change summaries; no agent access',async()=>{
  for (const method of ['GET','PUT','POST','DELETE']) {
    const url=method==='POST'?route+'/cancel':route;
    assert.equal((await call(method,undefined,'',url,{authorization:`Bearer ${admin}`})).status,401);
    assert.equal((await call(method,undefined,host,url)).status,401);
    if(method!=='GET')assert.equal((await call(method,{},admin,url,{'x-openroom':''})).status,403);
  }
  const {status,data}=await call();
  assert.equal(status,200);
  assert.equal(data.status,'none');
  assert.equal((await call('GET',undefined,admin,route+'0')).status,404);
  assert.equal(uploads,0);
});
const ff=spawnSync('ffmpeg',['-version']);
const media = {skip:ff.error?.code==='ENOENT' && !process.env.CI ? 'install FFmpeg for the media exercise' : false};
test('admin consent → ordered real WebM audio → private result; source deletion invalidates it',
  media,async()=>{
    const audio=spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=1',
      '-f','lavfi','-i','color=size=64x48:duration=1','-c:v','libvpx','-c:a','libopus','-f','webm','pipe:1']);
    assert.equal(audio.status,0);
    for (const r of Object.values(store.data.recordings)) {
      writeFileSync(path.join(dir,'recordings',r.id+'.webm'),audio.stdout);
      r.size=audio.stdout.length;
    }
    store.save();
    const {hasKey,...cfg}=(await call('GET',undefined,admin,'/api/admin/ai')).data;
    const settings=await call('PUT',{...cfg,enabled:true,apiKey:key},admin,'/api/admin/ai');
    const {revision}= (await call()).data;
    const body={revision,settingsRevision:settings.data.revision,partIds:[id,second],consent:true,kind:'meeting',language:'en'};
    assert.equal((await call('PUT',{...body,consent:false})).status,400);
    store.data.rooms.test={roomId,e2ee:'test'};
    assert.equal((await call('PUT',body)).status,409);
    delete store.data.rooms.test;
    assert.equal(uploads,0);
    const started=await call('PUT',body);
    assert.equal(started.status,202);
    assert.equal((await call('PUT',body)).status,409);
    let result;
    for(let i=0;i<100;i++) {
      result=(await call()).data;
      if(result.status!=='running')break;
      await pause(100);
    }
    assert.equal(result.status,'complete',result.error);
    assert.equal(result.summary.text,'Test minutes');
    assert.equal(uploads,2);
    assert.equal(completions,1);
    assert.equal((await call('GET',undefined,host)).status,401);
    assert.ok(!readFileSync(path.join(dir,'openroom.json'),'utf8').includes('Test minutes'));
    assert.equal((await call('DELETE',undefined,admin,'/api/recordings/'+second)).status,200);
    assert.equal((await call()).data.summary,undefined);
    assert.equal((await call('GET',undefined,admin,'/api/recordings/'+id)).status,200);
  });

async function sourceJob(t,bytes) {
  const token = issueSession(email,'admin');
  const partId = randomUUID().replaceAll('-','').slice(0,16);
  const url = '/api/admin/summaries/'+partId;
  const part = {...record(partId,1,bytes.length),sessionId:roomId+':'+randomUUID(),driveId:'clip'};
  assert.equal(applyDriveSettings({mode:'oauth',clientId:'123-fixture.apps.googleusercontent.com',clientSecret:'test-only'}),undefined);
  saveRefreshToken('fixture');
  t.after(() => { disconnectDrive(); delete store.data.recordings[partId]; });
  part.export = {...recordingIntent(),state:'verified',allocatedId:part.driveId,folderId:'folder',
    sha256:createHash('sha256').update(bytes).digest('hex'),verifiedAt:Date.now()};
  store.data.recordings[partId] = part;
  const {hasKey,...cfg} = (await call('GET',undefined,admin,'/api/admin/ai')).data;
  const settings = await call('PUT',{...cfg,enabled:true,apiKey:key},admin,'/api/admin/ai');
  assert.equal(settings.status,200);
  const body = {revision:(await call('GET',undefined,admin,url)).data.revision,settingsRevision:settings.data.revision,
    partIds:[partId],consent:true,kind:'meeting',language:'en'};
  async function run() {
    assert.equal((await call('PUT',body,token,url)).status,202);
    for(let i=0;i<100;i++) {
      const result = (await call('GET',undefined,admin,url)).data;
      if (result.status!=='running') return result;
      await pause(30);
    }
    assert.fail('job did not settle');
  }
  return {token,part,run};
}

for (const during of ['token','metadata']) {
  test(`logout during Drive ${during} prevents any subsequent request`,async t => {
    const bytes = Buffer.from('fixture');
    const {token,part,run} = await sourceJob(t,bytes);
    const calls = [];
    let logout;
    t.mock.method(globalThis,'fetch',async url => {
      const stage = url.endsWith('/token') ? 'token' : url.includes('fields=') ? 'metadata' : 'media';
      calls.push(stage);
      if (stage === during) logout = await call('POST',{},token,'/api/auth/logout');
      if (stage === 'token') return Response.json({access_token:'fixture'});
      if (stage === 'metadata') return Response.json({id:part.driveId,size:String(part.size),trashed:false,
        parents:['folder'],capabilities:{canDownload:true},sha256Checksum:part.export.sha256});
      return new Response(bytes);
    });
    const result = await run();
    assert.equal(logout.status,200);
    assert.deepEqual(calls,during==='token' ? ['token'] : ['token','metadata']);
    assert.equal(result.error,'stale');
    assert.equal(result.summary,undefined);
  });
}

const oauthUrl = '/api/admin/drive/oauth-url?redirectUri='+encodeURIComponent(origin+'/api/drive/oauth-callback');
test('OAuth URL creation during Drive token lookup prevents metadata even with the same destination',async t => {
  const {run} = await sourceJob(t,Buffer.from('fixture'));
  let oauth;
  const net = t.mock.method(globalThis,'fetch',async url => {
    assert.equal(url,'https://oauth2.googleapis.com/token');
    oauth = await call('GET',undefined,admin,oauthUrl);
    return Response.json({access_token:'fixture'});
  });
  const result = await run();
  assert.equal(oauth.status,200);
  assert.equal(net.mock.callCount(),1);
  assert.equal(result.error,'stale');
});

test('OAuth URL creation during transcription does not discard local work, even with a Drive copy',media,async t => {
  const audio = spawnSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=0.5','-c:a','libopus','-f','webm','pipe:1']);
  assert.equal(audio.status,0);
  const {part,run} = await sourceJob(t,audio.stdout);
  writeFileSync(path.join(dir,'recordings',part.id+'.webm'),audio.stdout);
  let oauth;
  const calls = [];
  t.mock.method(globalThis,'fetch',async url => {
    calls.push(url);
    if (url.endsWith('/transcriptions')) {
      oauth = await call('GET',undefined,admin,oauthUrl);
      return Response.json({text:'Test audio'});
    }
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Local minutes'}]}]});
  });
  const result = await run();
  assert.equal(oauth.status,200);
  assert.equal(result.status,'complete',result.error);
  assert.equal(result.summary.text,'Local minutes');
  assert.deepEqual(calls,['https://api.openai.com/v1/audio/transcriptions','https://api.openai.com/v1/responses']);
});
