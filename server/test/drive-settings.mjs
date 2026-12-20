import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drive-settings-'));
Object.assign(process.env, { DATA_DIR: dir, DRIVE_CLIENT_SECRET: '', DRIVE_CLIENT_ID: '', DRIVE_VAULT_KEY: '', DRIVE_SERVICE_ACCOUNT: '' });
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
const disconnect = (body, token = admin) => call('admin/drive/oauth', body, token, 'DELETE');
const vault = path.join(dir,'drive-settings.vault');
const key = path.join(dir,'drive-settings.key');

test('portal setup is admin-only and OAuth is ready immediately; no secrets in config or JSON', async () => {
  assert.equal((await call(route,settings,'')).status,401);
  assert.equal((await call(route,settings,host)).status,401);
  assert.equal((await call(route,settings,admin,'PUT','https://other.example')).status,403);
  for (const bad of [{clientId:'wrong'}, {clientSecret:''}, {clientSecret:'bad secret'}, {refreshToken:'x'}, {mode:'other'}]) {
    assert.equal((await putDrive({...settings,...bad})).status,400);
  }
  assert.equal(fs.existsSync(vault),false);
  const result = await putDrive(settings);
  assert.equal(result.status,200);
  assert.equal(result.data.oauthReady,true);
  assert.equal(result.data.driveMode,'none');
  assert.equal((await cfg()).driveSource,'portal');
  assert.equal((await cfg()).driveClientId,clientId);
  assert.equal((await call('admin/status')).data.driveClientId,undefined);
  assert.equal((await call('admin/status')).data.driveRevision,undefined);
  assert.equal(new URL((await call(endpoint)).data.url).searchParams.get('client_id'),clientId);
  for(const f of [vault,key,path.join(dir,'openroom.json')]) {
    assert.equal(fs.statSync(f).mode & 0o777,0o600);
    assert.ok(!fs.readFileSync(f).includes(clientSecret));
  }
  assert.equal(fs.statSync(key).size,32);
  const reload=await import('../dist/driveVault.js?reload');
  assert.ok(reload.effectiveDrive().clientSecret===clientSecret);
});

test('portal tokens stay bound to the saved client; disconnect and edits invalidate callbacks', async t => {
  const refresh = crypto.randomUUID();
  const exchange = t.mock.method(globalThis, 'fetch', async (url,req) => {
    assert.equal(url,'https://oauth2.googleapis.com/token');
    assert.ok(req.body.get('client_secret')===clientSecret);
    return Response.json({refresh_token:refresh});
  });
  const callback = async () => 'drive/oauth-callback?code=test&state='+new URL((await call(endpoint)).data.url).searchParams.get('state');
  const stale=await callback();
  assert.equal((await putDrive(settings)).status,200);
  assert.equal((await call(stale)).location,'/admin?drive=error');
  assert.equal(exchange.mock.callCount(),0);
  const before = (await cfg()).driveRevision;
  assert.equal((await call(await callback())).location,'/admin?drive=ok');
  const { driveRevision } = await cfg();
  assert.notEqual(driveRevision, before);
  assert.equal((await disconnect({ driveRevision: before })).status,409);
  assert.equal((await disconnect(undefined)).status,409);
  assert.equal((await disconnect({ driveRevision },host)).status,401);
  assert.equal((await disconnect({ driveRevision, confirmLegacy:true })).status,409);
  assert.equal((await cfg()).driveMode,'oauth');
  assert.ok(!JSON.stringify(await cfg()).includes(refresh));
  assert.ok(!fs.readFileSync(vault).includes(refresh));
  assert.ok((await import('../dist/driveVault.js?connected')).readRefreshToken()===refresh);
  assert.equal((await putDrive({mode:'off'})).status,409);
  assert.equal((await disconnect({ driveRevision })).status,200);
  assert.notEqual((await cfg()).driveRevision, driveRevision);
  assert.equal((await cfg()).oauthReady,true);
  assert.equal((await cfg()).driveMode,'none');
  assert.equal((await call('admin/drive/oauth-url?redirectUri=https://other.example/api/drive/oauth-callback')).status,400);
});

test('advanced service account is validated before save; explicit off never falls back to env', async () => {
  const { privateKey }=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const private_key=privateKey.export({type:'pkcs8',format:'pem'});
  const account={type:'service_account',client_email:'upload@example.iam.gserviceaccount.com',private_key};
  const data={mode:'service-account',serviceAccount:JSON.stringify(account),folderId:'1DemoFolder_ABC-123'};
  for (const bad of [{folderId:''},{folderId:'https://example.test'},{serviceAccount:'{}'},
    {serviceAccount:JSON.stringify({...account,private_key:'bad'})},{serviceAccount:JSON.stringify({...account,client_email:'bad'})}]) {
    assert.equal((await putDrive({...data,...bad})).status,400);
  }
  const result=await putDrive(data);
  assert.equal(result.status,200);
  assert.equal(result.data.driveMode,'service-account');
  assert.equal(result.data.driveFolderId,data.folderId);
  assert.ok(!JSON.stringify(result).includes('private_key') && !JSON.stringify(await cfg()).includes(account.client_email));
  assert.equal((await call(endpoint)).status,400);
  for(const f of [vault,path.join(dir,'openroom.json')]) assert.ok(!fs.readFileSync(f).includes('PRIVATE KEY'));
  const reload=await import('../dist/driveVault.js?advanced');
  assert.ok(JSON.parse(reload.effectiveDrive().serviceAccount).private_key===private_key);
  assert.equal((await putDrive({mode:'service-account',folderId:'changed'})).status,200);
  assert.equal((await cfg()).driveFolderId,'changed');
  config.driveServiceAccount=data.serviceAccount;
  store.data.admin.driveFolderId='legacy';
  assert.equal((await putDrive({mode:'off'})).status,200);
  assert.equal((await cfg()).driveMode,'none');
  assert.equal(reload.effectiveDrive().serviceAccount,'');
  config.driveServiceAccount='';
});

test('missing or wrong key locks the stored destination and cannot silently switch to environment', async () => {
  assert.equal((await putDrive(settings)).status,200);
  const original=fs.readFileSync(vault);
  const localKey=fs.readFileSync(key);
  fs.unlinkSync(key);
  config.driveServiceAccount='legacy';
  assert.equal((await cfg()).driveMode,'locked');
  assert.equal((await putDrive({mode:'off'})).status,503);
  const locked = await cfg();
  assert.equal(locked.driveSource,'locked');
  assert.equal((await disconnect({ driveRevision:locked.driveRevision, confirmLegacy:true })).status,503);
  assert.equal(fs.existsSync(key),false);
  fs.writeFileSync(key,localKey,{mode:0o600});
  config.driveVaultKey=crypto.randomBytes(32).toString('hex');
  assert.equal((await cfg()).driveMode,'locked');
  assert.equal((await putDrive(settings)).status,503);
  assert.ok(fs.readFileSync(vault).equals(original));
  config.driveVaultKey='';config.driveServiceAccount='';
  assert.equal((await cfg()).oauthReady,true);
});

test('recording export uses the selected service identity and shared-drive folder; write failures preserve it', async t => {
  const {privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const account={type:'service_account',client_email:'upload@example.iam.gserviceaccount.com',
    private_key:privateKey.export({type:'pkcs8',format:'pem'})};
  const folderId='FolderForClassA';
  assert.equal((await putDrive({mode:'service-account',serviceAccount:JSON.stringify(account),folderId})).status,200);
  const old = fs.readFileSync(vault);
  const rename = t.mock.method(fs,'renameSync',()=>{throw new Error('save failed')});
  assert.equal((await putDrive({mode:'off'})).status,503);
  rename.mock.restore();
  assert.ok(fs.readFileSync(vault).equals(old));
  const requests=[];
  let multipart;
  t.mock.method(globalThis,'fetch',async (url,req)=>{
    if (url==='https://oauth2.googleapis.com/token') {
      const assertion = req.body.get('assertion');
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1],'base64url'));
      requests.push(claims.iss);
      return Response.json({access_token:crypto.randomUUID()});
    }
    if (new URL(url).pathname==='/drive/v3/files/generateIds') return Response.json({ids:['uploaded']});
    if (new URL(url).pathname==='/drive/v3/files/uploaded') return Response.json({id:'uploaded',parents:[folderId],
      size:'16',sha256Checksum:crypto.createHash('sha256').update(JSON.stringify('test recording')).digest('hex'),
      trashed:false,capabilities:{canDownload:true}});
    multipart={redirect:req.redirect,signal:req.signal};
    requests.push(new URL(url).searchParams.get('supportsAllDrives'),req.body.includes(folderId));
    return Response.json({id:'uploaded'});
  });
  const r=await call('recordings','test recording',admin,'POST');
  assert.equal(r.status,200);
  for(let i=0; i<50 && store.data.recordings[r.data.id]?.export?.state!=='verified';i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(store.data.recordings[r.data.id]?.driveId,'uploaded');
  assert.equal(store.data.recordings[r.data.id]?.export?.state,'verified');
  assert.deepEqual(requests,[account.client_email,'true',true]);
  assert.equal(multipart.redirect,'error');
  assert.equal(multipart.signal,undefined,'large service-account uploads must not inherit a request deadline');
});

test('environment identity is not copied into the browser vault when only its folder changes', async () => {
  fs.unlinkSync(vault);
  fs.unlinkSync(key);
  config.driveServiceAccount='environment-only';
  assert.equal((await putDrive({mode:'service-account',folderId:'FolderA'})).status,200);
  const state=await cfg();
  assert.equal(state.driveSource,'environment');
  assert.equal(state.driveFolderId,'FolderA');
  assert.equal(fs.existsSync(vault),false);
  assert.equal(fs.existsSync(key),false);
  config.driveServiceAccount='';
});

test('stale tab cannot pair a new service identity with its old folder, overwrite or disable it', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = name => JSON.stringify({ type: 'service_account', client_email: `${name}@example.iam.gserviceaccount.com`,
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  const mode = 'service-account';
  const tab = await putDrive({ mode, serviceAccount: account('a'), folderId: 'X' });
  assert.equal(tab.status, 200);
  const current = await putDrive({ mode, serviceAccount: account('b'), folderId: 'Y' });
  assert.equal(current.status, 200);
  const driveRevision = tab.data.driveRevision;
  const original = fs.readFileSync(vault);
  const stale = await call(route, { mode, folderId: 'X', driveRevision });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error, 'stale-drive');
  assert.ok(typeof driveRevision === 'string' && driveRevision.length > 0);
  assert.notEqual(current.data.driveRevision, driveRevision);
  for (const bad of [undefined, null, 0, [current.data.driveRevision], 'wrong', driveRevision]) {
    assert.equal((await call(route, { mode: 'off', driveRevision: bad })).status, 409);
  }
  assert.equal((await call(route, { ...settings, driveRevision })).status, 409);
  assert.equal((await call('admin/config', { driveFolderId: 'X', driveRevision: current.data.driveRevision })).status, 409);
  assert.ok(fs.readFileSync(vault).equals(original));
  assert.equal((await cfg()).driveFolderId, 'Y');
  const saved = await call(route, { mode, folderId: 'Z', driveRevision: current.data.driveRevision });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.driveFolderId, 'Z');
  assert.notEqual(saved.data.driveRevision, current.data.driveRevision);
  const { effectiveDrive } = await import('../dist/driveVault.js');
  assert.ok(effectiveDrive().serviceAccount === account('b'));
});

test('legacy folder writes require a current environment snapshot and invalidate prior edits', async () => {
  fs.rmSync(vault, { force: true });
  config.driveServiceAccount = 'environment-only';
  const { driveRevision } = await cfg();
  const update = { driveFolderId: 'NewFolder', driveRevision };
  const saved = await call('admin/config', update);
  assert.equal(saved.status, 200);
  assert.notEqual(saved.data.driveRevision, driveRevision);
  assert.equal((await call('admin/config', { driveFolderId: 'OldFolder' })).status, 409);
  assert.equal((await call('admin/config', { ...update, driveFolderId: 'OldFolder' })).status, 409);
  assert.equal((await call(route, { mode: 'off', driveRevision })).status, 409);
  assert.equal((await cfg()).driveFolderId, 'NewFolder');
  assert.equal((await call('admin/config', { allowedDomains: ['*'] })).status, 200);
  assert.equal((await cfg()).driveRevision, saved.data.driveRevision);
  config.driveServiceAccount = '';
});

test('damaged legacy OAuth needs explicit recovery and cannot activate a service account on failure or success', async t => {
  fs.rmSync(vault, { force: true });
  const legacy = path.join(dir, 'drive.vault');
  config.driveServiceAccount = 'environment-only';
  store.commitAdmin({ ...store.data.admin, driveFolderId: 'DoNotUse' });
  fs.writeFileSync(legacy, 'damaged', { mode: 0o600 });
  const locked = await cfg();
  assert.equal(locked.driveMode, 'locked');
  assert.equal(locked.driveSource, 'environment');
  const { driveRevision } = locked;
  const recovery = { driveRevision, confirmLegacy: true };
  assert.equal((await disconnect(recovery, host)).status, 401);
  assert.equal((await disconnect({ ...recovery, driveRevision: 'wrong' })).status, 409);
  assert.equal((await disconnect({ driveRevision })).status, 409);
  assert.equal((await disconnect({ driveRevision, confirmLegacy: 'true' })).status, 409);
  assert.equal((await call('admin/config', { driveFolderId: 'unsafe', driveRevision })).status, 409);
  assert.equal((await putDrive({ mode: 'off' })).status, 503);
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('commit failed'); });
  assert.equal((await disconnect(recovery)).status, 503);
  rename.mock.restore();
  assert.ok(fs.existsSync(legacy));
  assert.equal(store.data.admin.driveFolderId, 'DoNotUse');
  assert.equal((await cfg()).driveRevision, driveRevision);
  const remove = t.mock.method(fs, 'rmSync', () => { throw new Error('delete failed'); });
  assert.equal((await disconnect(recovery)).status, 503);
  remove.mock.restore();
  assert.equal((await cfg()).driveMode, 'locked');
  assert.ok(fs.existsSync(legacy));
  assert.equal(store.data.admin.driveFolderId, '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'openroom.json'))).admin.driveFolderId, '');
  const retry = (await cfg()).driveRevision;
  assert.notEqual(retry, driveRevision);
  assert.equal((await disconnect({ driveRevision: retry, confirmLegacy: true })).status, 200);
  assert.equal(fs.existsSync(legacy), false);
  const state = await cfg();
  assert.notEqual(state.driveRevision, retry);
  assert.equal(state.hasServiceAccount, true);
  assert.equal(state.driveMode, 'none');
  assert.equal(state.driveFolderId, '');
  config.driveServiceAccount = '';
});

test('Drive compares against the committed revision after reading the body, not at request start', async () => {
  const { Readable } = await import('node:stream');
  for (const [method, url] of [['PUT', route], ['DELETE', 'admin/drive/oauth']]) {
    const { driveRevision } = await cfg();
    let committed;
    const req = Readable.from((async function* () {
      committed = await call(route, { ...settings, driveRevision });
      yield JSON.stringify(method === 'PUT' ? { mode: 'off', driveRevision } : { driveRevision });
    })());
    Object.assign(req, { method, url: '/api/' + url, headers: { cookie: `__Host-openroom=${admin}`,
      host: 'localhost', origin: 'http://localhost', 'x-openroom': '1' } });
    const res = new http.ServerResponse(req);
    await handleApi(req, res, {});
    assert.equal(committed.status, 200);
    assert.equal(res.statusCode, 409);
    assert.equal((await cfg()).driveRevision, committed.data.driveRevision);
    assert.equal((await cfg()).oauthReady, true);
  }
});
