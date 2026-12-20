import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'record-library-'));
Object.assign(process.env, { DATA_DIR: dir, RECORDINGS_DIR: path.join(dir,'recordings'), DRIVE_CLIENT_SECRET: '', DRIVE_CLIENT_ID: '', DRIVE_VAULT_KEY: '', DRIVE_SERVICE_ACCOUNT: '' });
const { store } = await import('../dist/store.js');
const { config } = await import('../dist/config.js');
const { handleApi } = await import('../dist/httpApi.js');
const { issueSession } = await import('../dist/auth.js');
const server = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404);res.end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const origin = `http://127.0.0.1:${server.address().port}`;
const email = 'admin@example.test';
store.commitAdmin({ ...store.data.admin, configured: true, allowedDomains:['example.test'], email });
const admin = issueSession(email,'admin');
const host = issueSession('host@example.test','host');
const localFetch = fetch;
const roomId='abc123456789abcd';
const {createMeeting}=await import('../dist/sessions.js');
createMeeting(roomId,'demo','Physics',email);
const section=crypto.randomUUID();
const startedAt=Date.now();
const headers = token=>({origin,'X-OpenRoom':'1',cookie:`__Host-openroom=${token}`});
async function upload(part,overrides={},token=admin){
 const meta={roomId,section,part,startedAt,durationMs:3500,...overrides};
 return localFetch(origin+'/api/recordings?room=Test',{method:'POST',headers:{...headers(token),'x-openroom-part':JSON.stringify(meta)},body:'test'});
}
test('recording parts can be ordered within a sitting but not merged by display name',async()=>{
 const ids=[];
 for(const args of [[1],[2],[1,{section:crypto.randomUUID()}]]){
  const res=await upload(...args);assert.equal(res.status,200);ids.push((await res.json()).id);
 }
 const list=await (await localFetch(origin+'/api/recordings',{headers:headers(admin)})).json();
 const [a,b,c]=ids.map(id=>list.recordings.find(r=>r.id===id));
 assert.equal(a.roomName,'Physics');assert.equal(a.part,1);assert.equal(b.part,2);
 assert.equal(a.durationMs,3500);assert.equal(a.startedAt,startedAt);
 assert.ok(a.sessionId);assert.equal(a.sessionId,b.sessionId);assert.notEqual(b.sessionId,c.sessionId);
 assert.equal((await upload(0)).status,400);
 assert.equal((await upload(1,{durationMs:-1})).status,400);
 assert.equal((await upload(1,{},host)).status,403);
 const legacy=await localFetch(origin+'/api/recordings?room=Test',{method:'POST',headers:headers(admin),body:'old'});
 assert.equal(legacy.status,200);assert.equal(store.data.recordings[(await legacy.json()).id].sessionId,undefined);
});

test('a first recording part can finish after purge and close only for the owner or admin during grace', async t => {
 const {logMeetingEvent,closeMeeting}=await import('../dist/sessions.js');
 const {recordingMeta}=await import('../dist/recordingMeta.js');
 const tail={roomId:'0123456789abcdef',section:crypto.randomUUID(),startedAt:Date.now()};
 createMeeting(tail.roomId,'tail','Original title','host@example.test');
 logMeetingEvent(tail.roomId,'joined','Private name');
 const purge=await localFetch(origin+'/api/admin/privacy',{method:'DELETE',headers:headers(admin)});
 assert.equal(purge.status,200);
 closeMeeting(tail.roomId);
 assert.equal(store.data.meetings[tail.roomId],undefined);
 const other=issueSession('other@example.test','host');
 assert.equal((await upload(1,tail,other)).status,403);
 assert.equal((await upload(1,tail,'')).status,401);
 assert.equal((await upload(1,{...tail,roomId:'1111111111111111'},admin)).status,403);
 for(const token of [host,admin]){
  const section=crypto.randomUUID();
  const result=await upload(1,{...tail,section},token);
  assert.equal(result.status,200);
  const part=store.data.recordings[(await result.json()).id];
  assert.equal(part.roomName,'Original title');
  assert.equal(part.sessionId,`${tail.roomId}:${section}`);
 }
 assert.equal(store.data.meetings[tail.roomId],undefined);
 const later=Date.now()+6*60_000;
 t.mock.method(Date,'now',()=>later);
 const header=JSON.stringify({...tail,part:2,durationMs:3500});
 assert.equal(recordingMeta(header,{role:'admin',email}).error,403);
});

const vault=await import('../dist/driveVault.js');
const content=Buffer.from('webm-fixture');
const driveFile='Demo_123';
async function seedDriveCopy(){
 const result=await localFetch(origin+'/api/recordings?room=Drive',{method:'POST',headers:headers(admin),body:content});
 assert.equal(result.status,200);
 const record=store.data.recordings[(await result.json()).id];
 record.driveId=driveFile;store.save();return record;
}
const media=(record,token=admin)=>localFetch(origin+'/api/recordings/'+record.id+'/drive',{headers:headers(token)});
test('Drive playback uses only a stored ID, checks admin and download access, and audits before delivery',async t=>{
 const rec=await seedDriveCopy();
 const setup=await localFetch(origin+'/api/admin/config',{headers:headers(admin)});
 const credentials={mode:'oauth',clientId:'123456-library.apps.googleusercontent.com',clientSecret:crypto.randomUUID(),driveRevision:(await setup.json()).driveRevision};
 const r=await localFetch(origin+'/api/admin/drive/settings',{method:'PUT',headers:headers(admin),body:JSON.stringify(credentials)});assert.equal(r.status,200);
 vault.saveRefreshToken(crypto.randomUUID());
 let download=true, calls=0, bytes=0;
 const googleToken=crypto.randomUUID();
 t.mock.method(globalThis,'fetch',async (input,options)=>{
  calls++;
  const u=new URL(input);if(u.href==='https://oauth2.googleapis.com/token')return Response.json({access_token:googleToken});
  assert.equal(u.origin,'https://www.googleapis.com');assert.equal(u.pathname,'/drive/v3/files/'+driveFile);
  assert.ok(options.headers.authorization===`Bearer ${googleToken}`);
  assert.equal(options.redirect,'error');
  if(u.searchParams.get('alt')!=='media')return Response.json({id:driveFile,size:String(rec.size),trashed:false,capabilities:{canDownload:download}});
  bytes++;return new Response(content,{headers:{'content-length':String(rec.size)}});
 });
 const before=store.data.downloads.length;
 assert.equal((await media(rec,host)).status,401);assert.equal((await media(rec,'')).status,401);
 assert.equal(calls,0);
 const served=await media(rec);assert.equal(served.status,200);
 assert.equal(served.headers.get('content-type'),'video/webm');
 assert.ok(Buffer.from(await served.arrayBuffer()).equals(content));
 assert.equal(store.data.downloads.length,before+1);assert.equal(store.data.downloads.at(-1).recordingId,rec.id);
 download=false;assert.equal((await media(rec)).status,502);assert.equal(bytes,1);
 assert.equal(store.data.downloads.length,before+1);vault.disconnectDrive();
});

const remove=(rec,kind,token=admin)=>localFetch(`${origin}/api/recordings/${rec.id}/${kind}`,{method:'DELETE',headers:headers(token)});
test('forget is metadata only, and a failed Drive check or stale client cannot destroy the local file',async()=>{
 const rec=await seedDriveCopy();const file=path.join(dir,'recordings',rec.id+'.webm');
 assert.equal((await remove(rec,'entry',host)).status,401);
 assert.equal((await remove(rec,'entry')).status,409);
 assert.equal((await remove(rec,'local')).status,409);
 assert.ok(fs.existsSync(file));assert.ok(store.data.recordings[rec.id]);
 fs.unlinkSync(file);
 assert.equal((await remove(rec,'entry')).status,200);
 assert.equal(store.data.recordings[rec.id],undefined);
});

test('local release must verify current size, checksum, access, file identity and session, never delete remote content',async t=>{
 const {releaseLocal}=await import('../dist/localRelease.js');
 const rec=await seedDriveCopy();const file=path.join(dir,'recordings',rec.id+'.webm');
 const meta={id:driveFile,size:String(content.length),sha256Checksum:crypto.createHash('sha256').update(content).digest('hex'),trashed:false,capabilities:{canDownload:true}};
 let ok=true,bad={};const access=async()=>crypto.randomUUID();const current=()=>ok;
 t.mock.method(globalThis,'fetch',async(input,opts)=>{
  assert.equal(opts.method??'GET','GET');assert.equal(opts.redirect,'error');
  if(bad.stale)ok=false;
  return Response.json({...meta,...bad});
 });
 for (bad of [{id:'other'},{size:'1'},{sha256Checksum:null},{sha256Checksum:'wrong'},{trashed:true},{capabilities:{canDownload:false}},{stale:true}]){
  assert.equal(await releaseLocal(rec,file,access,current),false);assert.ok(fs.existsSync(file));
 }
 ok=true;bad={};assert.equal(await releaseLocal(rec,file,access,current),true);
 assert.equal(fs.existsSync(file),false);assert.equal(store.data.recordings[rec.id].driveId,driveFile);
});
