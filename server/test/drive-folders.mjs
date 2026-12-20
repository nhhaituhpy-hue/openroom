import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-folders-'));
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
store.commitAdmin({ ...store.data.admin, configured: true, email });
const admin = issueSession(email,'admin');
const host = issueSession('host@example.test','host');
const localFetch = fetch;
const route = 'admin/drive/settings';
const clientId = '123456-demo.apps.googleusercontent.com';
const clientSecret = crypto.randomUUID();
const settings = { mode: 'oauth', clientId, clientSecret };
const endpoint = `admin/drive/oauth-url?redirectUri=${encodeURIComponent(origin + '/api/drive/oauth-callback')}`;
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
const folderRoute = 'admin/drive/folder';
const mimeType = 'application/vnd.google-apps.folder';
function quotedName(q) {
  const marker = "name = '";
  const start = q.indexOf(marker);
  if (start < 0) return undefined;
  let name = '';
  for (let i = start + marker.length; i < q.length; i++) {
    if (q[i] === "'") return name;
    if (q[i] === '\\' && ++i === q.length) return undefined;
    name += q[i];
  }
  return undefined;
}

test('folder fixture decodes escaped literals and rejects a missing closing quote in linear work', {timeout:2000},()=>{
  assert.equal(quotedName("name = 'O\\'Brien' and trashed = false"),"O'Brien");
  assert.equal(quotedName("name = '"+'\\a'.repeat(35000)),undefined);
});

function google(t) {
  const token=crypto.randomUUID(), folders=[], uploads=[], creates=[];
  const item = (id,name,parent='root') => ({ id,name,mimeType,parents:[parent],trashed:false,capabilities:{canAddChildren:true} });
  let allocated = 0;
  const state = { folders, uploads, creates, item, before:null, listError:false };
  t.mock.method(globalThis,'fetch',async (input,opts={})=>{
    const u=new URL(input);
    if(u.href==='https://oauth2.googleapis.com/token') {
      if(state.beforeToken) await state.beforeToken();
      return Response.json({access_token:token});
    }
    assert.equal(u.origin,'https://www.googleapis.com');
    assert.ok(opts.headers.authorization===`Bearer ${token}`);
    if(state.before) await state.before(u,opts);
    if(u.pathname==='/drive/v3/files/generateIds') return Response.json({ids:[`uploaded-${++allocated}`]});
    if(u.pathname==='/upload/drive/v3/files') {
      uploads.push(JSON.parse(opts.body.toString().split('\r\n\r\n')[1].split('\r\n')[0]));
      return Response.json({id:uploads.at(-1).id});
    }
    if(u.pathname==='/drive/v3/files' && opts.method==='POST') {
      const body=JSON.parse(opts.body);creates.push(body);
      const f={...item(`Folder${folders.length}`,body.name),...body};folders.push(f);
      return Response.json(f);
    }
    if(u.pathname==='/drive/v3/files') {
      if(state.listError)return Response.json({error:token},{status:403});
      const q=u.searchParams.get('q')??'';
      const parent=q.match(/'([\w-]+)' in parents/)?.[1];
      const name=quotedName(q);
      const files=folders.filter(f=>(!parent||f.parents.includes(parent)) && (!name||f.name===name) && !f.trashed);
      return Response.json({files});
    }
    const f=folders.find(f=>u.pathname===`/drive/v3/files/${f.id}`);
    return f ? Response.json(f) : Response.json({error:token},{status:404});
  });
  return state;
}
async function connect() {
  assert.equal((await putDrive(settings)).status,200);
  drive.saveRefreshToken(crypto.randomUUID());
  return (await cfg()).driveRevision;
}

test('only the administrator can select a writable folder without disconnecting; no grant on stale, invalid or foreign writes',async t=>{
  const g=google(t);
  const driveRevision=await connect();
  const existing={driveRevision,mode:'existing',id:'Demo_1'};
  assert.equal((await call(folderRoute,existing,host)).status,401);
  assert.equal((await call(folderRoute,existing,admin,'PUT','https://other.example')).status,403);
  assert.equal((await call(folderRoute,{...existing,id:'bad/value'})).status,400);
  assert.equal((await call(folderRoute,{driveRevision,mode:'create',name:'../bad'})).status,400);
  const chosen=g.item(existing.id,'Lớp 10');
  g.folders.push(chosen,{...g.item('unwritable','Private'),capabilities:{canAddChildren:false}});
  const list='admin/drive/folders?driveRevision='+driveRevision;
  assert.equal((await call(list,undefined,host)).status,401);
  assert.deepEqual((await call(list)).data.folders,[{id:chosen.id,name:chosen.name}]);
  assert.equal((await call(folderRoute,{...existing,id:'unwritable'})).data.error,'folder-unavailable');
  const ok=await call(folderRoute,existing);
  assert.equal(ok.status,200);assert.equal(ok.data.driveMode,'oauth');
  assert.deepEqual(ok.data.driveRoot,{id:chosen.id,name:chosen.name});
  assert.notEqual(ok.data.driveRevision,driveRevision);
  assert.equal((await call(folderRoute,{driveRevision,mode:'default'})).status,409);
  assert.equal((await call(list)).status,409);
  assert.equal(g.creates.length,0);
  const reload=await import('../dist/driveVault.js?folder');
  assert.deepEqual(reload.effectiveDrive().root,ok.data.driveRoot);
  assert.equal((await call('admin/status')).data.driveRoot,undefined);
  assert.ok(!fs.readFileSync(path.join(dir,'drive-settings.vault')).includes(chosen.name));
  drive.disconnectDrive();assert.equal((await cfg()).driveRoot,undefined);
});

test('explicit Create always makes a fresh folder and never supplies the automatic OpenRoom root',async t=>{
  const g=google(t);await connect();
  t.after(()=>drive.disconnectDrive());
  async function select(mode,name) {
    const result=await call(folderRoute,{mode,name,driveRevision:(await cfg()).driveRevision});
    assert.equal(result.status,200);
    return result.data.driveRoot;
  }
  const first=await select('create','Classes');
  const custom=await select('create','OpenRoom');
  const second=await select('create','Classes');
  assert.notEqual(second.id,first.id);
  const automatic=await select('default');
  assert.notEqual(automatic.id,custom.id);
  assert.notEqual((await select('create','OpenRoom')).id,automatic.id);
  assert.deepEqual(await select('default'),automatic);
  assert.deepEqual(g.creates.map(f=>[f.name,f.appProperties.openroom]),[
    ['Classes','custom'],['OpenRoom','custom'],['Classes','custom'],['OpenRoom','root'],['OpenRoom','custom'],
  ]);
});

async function record(room='Lý 10',day='2026-12-20',part=1){
  const query=new URLSearchParams({room,day,filename:`recording-demo-${part}.webm`});
  const r=await call('recordings?'+query,'fixture',admin,'POST');
  assert.equal(r.status,200);
  return store.data.recordings[r.data.id];
}
async function exported(...parts) {
  for(let i=0;i<100 && parts.some(p=>!p.driveId || p.export?.state==='pending');i++) await new Promise(r=>setTimeout(r,10));
  assert.ok(parts.every(p=>p.driveId));
  assert.ok(parts.every(p=>p.export.state==='unverified'),'metadata GET 404 must retain each local file');
}

test('simultaneous uploads share one automatic root, then use host-local part dates and the correct room',async t=>{
  const g=google(t);await connect();
  const transfers=[];
  g.before=(url,opts)=>{
    if(url.pathname==='/upload/drive/v3/files') transfers.push({redirect:opts.redirect,signal:opts.signal});
  };
  const parts=await Promise.all([record('Lý 10','2026-12-20',1),record('Lý 10','2026-12-20',2)]);
  await exported(...parts);
  assert.equal(transfers.length,2);
  for(const transfer of transfers) {
    assert.equal(transfer.redirect,'error');
    assert.equal(transfer.signal,undefined,'large OAuth uploads must not inherit a request deadline');
  }
  assert.deepEqual(g.creates.map(f=>f.name),['OpenRoom','2026-12-20','Lý 10']);
  assert.deepEqual(g.creates.map(f=>f.parents[0]),['root','Folder0','Folder1']);
  assert.deepEqual(g.uploads.map(f=>f.parents[0]),['Folder2','Folder2']);
  assert.deepEqual((await cfg()).driveRoot,{id:'Folder0',name:'OpenRoom'});
  await exported(await record('Lý 10','2026-12-21',3));
  await exported(await record("O'Brien / A",'2026-12-21',4));
  await exported(await record("O'Brien / A",'2026-12-21',5));
  assert.deepEqual(g.creates.map(f=>f.name),['OpenRoom','2026-12-20','Lý 10','2026-12-21','Lý 10',"O'Brien ∕ A"]);
  assert.deepEqual(g.uploads.map(f=>f.parents[0]),['Folder2','Folder2','Folder4','Folder5','Folder5']);
  assert.equal((await call(folderRoute,{mode:'create',name:'Thực hành',driveRevision:(await cfg()).driveRevision})).status,200);
  await exported(await record());
  assert.equal(g.creates.at(-2).parents[0],'Folder6');
  assert.equal(g.uploads.at(-1).parents[0],'Folder8');
  drive.disconnectDrive();
});

test('Drive failure keeps local recording; no root fallback, no stale export after disconnect',async t=>{
  const g=google(t);const driveRevision=await connect();
  const active=g.item('chosen','Bài giảng');g.folders.push(active);
  const update=await call(folderRoute,{mode:'existing',id:active.id,driveRevision});
  const current=update.data.driveRevision;
  active.trashed=true;
  const failed=await record();
  const {changeRoot,recordingDay}=await import('../dist/driveFolders.js');
  const roll=Date.UTC(2027,0,1);
  assert.equal(recordingDay('2026-02-29',roll),'2027-01-01');
  assert.equal(recordingDay(null,roll),'2027-01-01');
  assert.equal(recordingDay('2028-02-29',roll),'2028-02-29');
  // Wait for the same folder queue to drain before inspecting the failed part.
  await assert.rejects(changeRoot({mode:'existing',id:active.id},()=>{},()=>{}));
  assert.equal(g.uploads.length,0);assert.equal(failed.driveId,undefined);
  assert.ok(fs.statSync(path.join(dir,'recordings',failed.id+'.webm')).size>0);
  active.trashed=false;
  let start,release;
  const started=new Promise(r=>{start=r});const held=new Promise(r=>{release=r});
  g.before=async()=>{start();await held};
  const pending=await record();await started;
  const remove=await call('admin/drive/oauth',{driveRevision:current},admin,'DELETE');
  release();assert.equal(remove.status,200);
  await assert.rejects(changeRoot({mode:'default'},()=>{},()=>{}));
  assert.equal(g.uploads.length,0);assert.equal(g.creates.length,0);
  assert.equal(pending.driveId,undefined);assert.equal((await cfg()).driveRoot,undefined);
});

test('legacy OAuth selection survives reload, never migrates secrets and disconnect clears the folder binding',async t=>{
  const g=google(t);fs.unlinkSync(path.join(dir,'drive-settings.vault'));
  Object.assign(config,{driveClientId:clientId,driveClientSecret:clientSecret,driveVaultKey:crypto.randomBytes(32).toString('hex')});
  drive.saveRefreshToken(crypto.randomUUID());
  const original=fs.readFileSync(path.join(dir,'drive.vault'));
  const choice=await call(folderRoute,{mode:'default',driveRevision:(await cfg()).driveRevision});
  assert.equal(choice.data.driveSource,'environment');
  assert.equal(choice.data.driveRoot.name,'OpenRoom');
  assert.ok(original.equals(fs.readFileSync(path.join(dir,'drive.vault'))));
  const reload=await import('../dist/driveVault.js?legacyfolder');
  assert.equal(reload.effectiveDrive().root.id,g.folders[0].id);
  assert.equal((await call('admin/drive/oauth',{driveRevision:choice.data.driveRevision},admin,'DELETE')).status,200);
  assert.ok(!fs.existsSync(path.join(dir,'drive-folder.vault')));
  drive.saveRefreshToken(crypto.randomUUID());
  assert.equal((await cfg()).driveRoot,undefined);
});

test('pending selection cannot survive a disconnect or leak provider diagnostics',async t=>{
  const g=google(t);
  drive.disconnectDrive();config.driveClientId='';config.driveClientSecret='';config.driveVaultKey='';
  const driveRevision=await connect();
  const list='admin/drive/folders?driveRevision='+driveRevision;
  g.listError=true;
  assert.deepEqual((await call(list)).data,{error:'folder-unavailable'});
  g.listError=false;
  let resume,entered;
  const blocked=new Promise(r=>{resume=r});const start=new Promise(r=>{entered=r});
  // Explicit creation has no lookup: pause at token exchange, before the POST is sent.
  g.beforeToken=async()=>{entered();await blocked};
  const saving=call(folderRoute,{driveRevision,mode:'create',name:'Lớp mới'});
  await start;
  const result=await call('admin/drive/oauth',{driveRevision},admin,'DELETE');
  resume();assert.equal(result.status,200);assert.equal((await saving).status,409);
  assert.equal(g.creates.length,0);assert.equal((await cfg()).driveRoot,undefined);
});

test('writable folder chooser never exposes credentials or falls back to a similarly named shared root',async t=>{
  const g=google(t);const driveRevision=await connect();
  g.folders.push(g.item('notours','OpenRoom'));
  const selected=await call(folderRoute,{mode:'default',driveRevision});
  assert.equal(selected.data.driveRoot.id,'Folder1');
  const switched=await call(folderRoute,{mode:'create',name:'Mới',driveRevision:selected.data.driveRevision});
  assert.equal(switched.data.driveRoot.name,'Mới');
  const back=await call(folderRoute,{mode:'default',driveRevision:switched.data.driveRevision});
  assert.equal(back.data.driveRoot.id,selected.data.driveRoot.id);
  assert.equal(g.creates.length,2);
  const folders=(await call('admin/drive/folders?driveRevision='+back.data.driveRevision)).data.folders;
  assert.ok(folders.every(f=>Object.keys(f).sort().join(',')==='id,name'));
  drive.disconnectDrive();
});
