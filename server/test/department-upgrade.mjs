import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const dir = mkdtempSync(join(tmpdir(),'department-owner-'));
process.env.DATA_DIR=dir;
const { handleApi } = await import('../dist/httpApi.js');
const { store } = await import('../dist/store.js');

test('every provisioned room persists its account and department at creation, including before manager sharing',async t=>{
  const server=http.createServer((req,res)=>handleApi(req,res,{getRoom:()=>undefined}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.close();rmSync(dir,{recursive:true,force:true});});
  const origin=`http://127.0.0.1:${server.address().port}`;
  let cookie='';
  async function post(path, data){
    const r=await fetch(origin+'/api/'+path,{method:'POST',headers:{origin,cookie,'X-OpenRoom':'1','Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal(r.status,200,path);
    if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
    return r.json();
  }
  const key=()=>randomBytes(24).toString('hex');
  await post('admin/setup',{name:'Setup',adminEmail:'admin@example.test',password:key()});
  await post('admin/directory',{revision:0,action:'department',name:'QA'});
  const departmentId=store.data.directory.departments[0].id;
  const email='host@example.test';
  const issued=await post('admin/directory',{revision:1,action:'account',name:'Host',departmentId,role:'host',email});
  const password=key();
  cookie='';
  await post('auth/activate',{token:issued.activationToken,password});
  await post('auth/password',{email,password});
  const {roomId,inviteCode}=await post('rooms',{name:'Handover'});
  const room=store.data.rooms[inviteCode];
  const ownerId=store.data.directory.accounts[0].id;
  assert.ok(room.ownerId===ownerId && room.departmentId===departmentId,'room must carry stable account and department');
  assert.ok(store.data.meetings[roomId].ownerId===ownerId,'meeting must carry the same account');
});
