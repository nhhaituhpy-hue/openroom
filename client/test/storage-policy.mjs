import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = f => readFileSync(new URL('../'+f,import.meta.url),'utf8');
test('independent retention policy offers all four modes, bounded days and destructive confirmation',()=>{
 const html=read('admin.html');
 const form=html.match(/<form id="storage-policy"[\s\S]*?<\/form>/)?.[0];
 assert.ok(form && !form.includes('drive-client-secret'));
 assert.deepEqual([...form.matchAll(/<option value="([^"]+)"/g)].map(m=>m[1]),['server','both','drive','temporary','1','3','7','15','30']);
 for(const name of ['storage-mode','storage-days']){
  assert.ok(form.includes(`aria-describedby="${name}-example`));
  assert.ok(form.includes(`id="${name}-example"`));
 }
 assert.match(html,/<dialog id="storage-confirm"[\s\S]*?id="storage-keep" autofocus/);
 const messages=read('src/i18n.ts').split('  vi: {');
 for(const [,key] of form.matchAll(/data-i18n="(storage\.[^"]+)"/g))for(const lang of messages)assert.ok(lang.includes(`'${key}':`),key);
});

test('bind save to both revisions, reject malformed and unavailable destinations and never assume cleanup',async()=>{
 const { storageRequest,confirmedPolicy }=await import('../src/storage-policy-model.ts');
 const state={storageRevision:'s',driveRevision:'d',driveConnected:true,storagePolicy:{mode:'both',days:7}};
 assert.deepEqual(storageRequest(state,'temporary','7'),{storageRevision:'s',driveRevision:'d',mode:'temporary',days:7});
 assert.equal(storageRequest(state,'drive','2'),null);
 assert.equal(storageRequest(state,'bogus','7'),null);
 assert.equal(storageRequest({...state,driveConnected:false},'drive','7'),null);
 assert.equal(storageRequest({...state,driveRevision:''},'drive','7'),null);
 assert.equal(storageRequest({...state,driveConnected:false},'server','7').mode,'server');
 const req=storageRequest(state,'drive','7');
 assert.equal(confirmedPolicy(req,{ok:true}),false);
 assert.equal(confirmedPolicy(req,{ok:true,...state}),false);
 assert.equal(confirmedPolicy(req,{ok:true,...state,storageRevision:'new',storagePolicy:{mode:'drive',days:7}}),true);
});

test('policy is loaded and cleared alongside the Drive settings; automatic removal requires explicit confirmation',()=>{
 const admin=read('src/admin.ts');assert.match(admin,/storage\.load\(cfg\)/);assert.match(admin,/storage\.clear\(\)/);
 const src=read('src/storage-policy.ts');assert.match(src,/dialog\.showModal\(\)/);assert.match(src,/\/api\/admin\/recording-policy/);assert.match(src,/response\.ok/);
});

test('remote-only entries do not offer missing local download or obsolete delete actions',()=>{
 const code=read('src/admin.ts');
 assert.ok(code.includes('initRecordingLibrary') || (code.includes('r.local !== false') && code.includes('https://drive.google.com/file/d/')));
});
