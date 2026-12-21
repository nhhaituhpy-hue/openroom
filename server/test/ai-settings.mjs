import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-settings-'));
process.env.DATA_DIR = dir;
const { store } = await import('../dist/store.js');
const { handleApi } = await import('../dist/httpApi.js');
const { issueSession } = await import('../dist/auth.js');
const srv = http.createServer(async (req, res) => {
  if (!await handleApi(req, res, {})) { res.writeHead(404); res.end(); }
});
await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
after(() => {srv.close(); fs.rmSync(dir, {recursive:true, force:true});});
const origin = `http://127.0.0.1:${srv.address().port}`;
const email = 'owner@example.test';
store.commitAdmin({...store.data.admin,configured:true,email,allowedDomains:['example.test']});
const admin = issueSession(email, 'admin'), host = issueSession('teacher@example.test','host');
const secret = 'sk-' + randomUUID();
const request = fetch;
let external = 0;
globalThis.fetch = async () => { external++; throw new Error('unexpected request'); };
async function api(token = admin, data, headers = {}) {
  const res = await request(origin+'/api/admin/ai', {method: data ? 'PUT' : 'GET',
    headers: {origin,'content-type':'application/json','x-openroom':'1',cookie:`__Host-openroom=${token}`,...headers},
    body:JSON.stringify(data)});
  const text = await res.text();
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.ok(!text.includes(secret));
  return [res.status,text && JSON.parse(text)];
}
test('AI is opt-in, admin cookie only, guarded against cross-origin writes',async () => {
  assert.equal((await api(''))[0], 401);
  assert.equal((await api('',undefined,{authorization:`Bearer ${admin}`}))[0],401);
  assert.equal((await api(host))[0],401);
  assert.equal((await api(host,{}))[0],401);
  assert.equal((await api(admin,{}, {origin:'https://example.org'}))[0],403);
  assert.equal((await api(admin,{}, {'x-openroom':''}))[0],403);
  const [status,s] = await api();
  assert.equal(status,200);
  assert.equal(s.enabled,false);
  assert.equal(s.hasKey,false);
  assert.equal(s.maxMinutes,120);
  assert.equal(external,0);
});

test('settings validate before saving; rotation, stale writes and removal never expose a key', async () => {
  const {hasKey,...defaults} = (await api())[1];
  const settings = {...defaults,enabled:true,apiKey:secret};
  for (const bad of [{apiKey:'sk-abc'},{apiKey:undefined},{apiKey:' ' + secret},{extra:true},{maxMinutes:0},
    {language:'fr'},{transcriptionModel:'other'},{summaryModel:'other'},{maxMinutes:481},{maxMinutes:1.3},
    {removeKey:true},{enabled:1},{revision:null},{apiKey:secret+'\n'}]) {
    assert.equal((await api(admin,{...settings,...bad}))[0],400);
  }
  const [status,result] = await api(admin,settings);
  assert.equal(status,200);
  assert.ok(result.hasKey && result.enabled);
  assert.notEqual(result.revision,settings.revision);
  assert.equal((await api(admin,settings))[0],409);
  const file = path.join(dir,'ai-settings.vault');
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  assert.ok(!fs.readFileSync(file).includes(secret));
  const {readAI} = await import('../dist/aiSettings.js?reload');
  assert.ok(readAI().apiKey === secret);
  const changed = {...defaults,language:'en',summaryModel:'gpt-5.5',revision:result.revision};
  const [,off] = await api(admin,changed);
  assert.ok(!off.enabled && off.hasKey && readAI().apiKey === secret);
  const key2 = 'sk-'+randomUUID();
  const [,rotated] = await api(admin,{...changed,revision:off.revision,apiKey:key2});
  assert.ok(readAI().apiKey === key2 && !JSON.stringify(rotated).includes(key2));
  const [,removed] = await api(admin,{...changed,revision:rotated.revision,removeKey:true});
  assert.ok(!removed.hasKey && !readAI().apiKey);
  const bytes = fs.readFileSync(file);
  bytes[20] ^= 1;
  fs.writeFileSync(file,bytes);
  assert.equal((await api())[0],503);
  assert.equal((await api(admin,settings))[0],503);
  assert.ok(fs.readFileSync(file).equals(bytes));
  assert.equal(external,0);
});
