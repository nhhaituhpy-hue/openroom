// Disposable, loopback-only. Never print cookies, claim links or invitations.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const dir = mkdtempSync(join(tmpdir(),'openroom-department-'));
const port = '31669';
const base = `http://127.0.0.1:${port}`;
const secret = () => randomBytes(24).toString('hex');
const sockets = [];
let server;
let admin;
async function start() {
  server = spawn(process.execPath, [fileURLToPath(new URL('../server/dist/index.js', import.meta.url))], {
    env: { DATA_DIR: dir, HOST: '127.0.0.1', PORT: port, ANNOUNCED_IP: '127.0.0.1',
      RTC_MIN_PORT: '27100', RTC_MAX_PORT: '27131', MEDIA_WORKERS: '1', LOG_OTP:'1' },
    stdio: ['ignore','pipe','ignore'],
  });
  await new Promise((resolve,reject) => {
    server.once('exit', () => reject(new Error('Exited before listening')));
    server.stdout.on('data', b => { if (b.includes('OpenRoom listening')) resolve(); });
  });
}
async function stop() {
  for (const s of sockets.splice(0)) s.close();
  if (server && server.exitCode === null && !server.signalCode) {
    const done = once(server,'exit');
    server.kill();
    await done;
  }
}
function socket(cookie) {
  const s = io(base,{transports:['websocket'],extraHeaders:{origin:base,cookie},forceNew:true,reconnection:false});
  sockets.push(s);
  return s;
}
async function joinHost(s,roomId) {
  return s.timeout(5000).emitWithAck('join',{roomId,role:'host',displayName:'Facilitator'});
}
async function api(path, cookie='', data, method=data?'POST':'GET') {
  const r = await fetch(base+'/api/'+path, {method,headers:{origin:base,cookie,'Content-Type':'application/json','X-OpenRoom':'1'},
    body: data ? JSON.stringify(data) : undefined });
  return {status:r.status, cookie:r.headers.get('set-cookie')?.split(';')[0], body:await r.json()};
}
async function directory() {
  const r = await api('admin/directory',admin);
  assert.equal(r.status,200);
  return r.body;
}
async function change(action,fields) {
  const {revision} = await directory();
  const r = await api('admin/directory',admin,{action,...fields,revision});
  assert.equal(r.status,200,action);
  return r.body;
}
async function signIn(email,password) {
  const r = await api('auth/password','',{email,password});
  assert.equal(r.status,200);
  assert.ok(r.cookie?.startsWith('__Host-openroom=') && !r.body.token);
  return r.cookie;
}
async function create(name,departmentId,role) {
  const email = `${name}@example.test`;
  const password = secret();
  const {activationToken} = await change('account',{email,name,role,departmentId});
  assert.ok(activationToken);
  const claim = {token:activationToken,password};
  assert.equal((await api('auth/activate','',claim)).status,200);
  assert.ok((await api('auth/activate','',claim)).status >= 400);
  const cookie = await signIn(email,password);
  const me = (await api('auth/me',cookie)).body;
  assert.equal(me.role,'host');
  assert.equal(me.account.departmentId,departmentId);
  assert.equal(me.account.role,role);
  return {cookie,id:me.account.id,email,password};
}
try {
  await start();
  const credentials = {adminEmail:'admin@example.test',password:secret(),name:'Administrator',allowedDomains:['example.test']};
  admin = (await api('admin/setup','',credentials)).cookie;
  assert.ok(admin);
  await change('department',{name:'Engineering'});
  await change('department',{name:'Sales'});
  const depts = (await directory()).departments;
  const a = depts.find(d=>d.name==='Engineering').id;
  const b = depts.find(d=>d.name==='Sales').id;
  const address = 'former@example.test';
  const otp = (await api('auth/request-otp','',{email:address})).body.debugCode;
  assert.ok(otp);
  const previous = (await api('auth/verify-otp','',{email:address,code:otp})).cookie;
  assert.equal((await api('rooms',previous)).status,200);
  await change('policy',{managed:true});
  assert.equal((await api('rooms',previous)).status,401);
  assert.ok(!(await api('auth/request-otp','',{email:address})).body.debugCode);
  const alice = await create('alice',a,'host');
  const bob = await create('bob',a,'host');
  const lead = await create('lead',a,'manager');
  const sales = await create('sales',b,'manager');
  assert.ok(!JSON.stringify(await directory()).includes('passwordHash'));
  for (const path of ['admin/directory','admin/config','admin/keys','admin/protection','recordings']) {
    assert.ok([401,403].includes((await api(path,lead.cookie)).status));
  }
  console.log('PASS managed sign-in, activation replay denied, unassigned sessions revoked and admin boundaries');
  const scheduledAt=Date.now()+3600000;
  const own=await api('rooms',alice.cookie,{name:'Private',scheduledAt,durationMinutes:30,waitingRoom:true});
  assert.equal(own.status,200);
  const {roomId,inviteCode}=own.body;
  const path=`rooms/${roomId}`;
  const rooms=async person=>(await api('rooms',person.cookie)).body.rooms;
  const first=(await rooms(lead)).find(r=>r.roomId===roomId);
  assert.equal(first.ownerId,alice.id);
  assert.equal(first.departmentId,a);
  const schedule={scheduledAt:scheduledAt+60000,durationMinutes:45,scheduleRevision:first.scheduleRevision};
  for (const user of [bob,sales]) {
    assert.equal((await rooms(user)).length,0);
    for (const [op,data] of [['schedule',schedule],['access',{waitingRoom:false}],['invite',{}]]) {
      assert.ok([403,404].includes((await api(`${path}/${op}`,user.cookie,data)).status));
    }
    assert.ok([403,404].includes((await api(path,user.cookie,undefined,'DELETE')).status));
    assert.equal((await joinHost(socket(user.cookie),roomId)).error,'forbidden');
  }
  assert.ok((await api(`${path}/schedule`,lead.cookie,{...schedule,publicSchedule:true})).status>=400);
  assert.equal((await api(`${path}/schedule`,lead.cookie,schedule)).status,200);
  assert.equal((await api(`${path}/schedule`,alice.cookie,schedule)).status,409);
  assert.equal((await api(`invites/${inviteCode}`)).body.waitingRoom,true);
  console.log('PASS one department manager, two private hosts, foreign manager, private schedule and stale revision');
  const transfer=async(ownerId)=>api(`${path}/transfer`,admin,{ownerId,expectedOwnerId:alice.id,revision:(await directory()).revision});
  assert.ok((await transfer(sales.id)).status>=400);
  assert.equal((await transfer(bob.id)).status,200);
  assert.equal((await rooms(alice)).length,0);
  assert.ok((await rooms(bob)).some(r=>r.roomId===roomId && r.ownerId===bob.id));
  assert.equal((await joinHost(socket(alice.cookie),roomId)).error,'forbidden');
  const active=socket(lead.cookie);
  assert.ok((await joinHost(active,roomId)).ok);
  const regular=socket(bob.cookie);
  assert.ok((await joinHost(regular,roomId)).ok);
  const closed=once(active,'disconnect',{signal:AbortSignal.timeout(6000)});
  await change('lock',{id:lead.id,disabled:true});
  await closed;
  assert.ok(regular.connected);
  assert.equal((await api('rooms',lead.cookie)).status,401);
  assert.ok((await api('auth/password','',{email:lead.email,password:lead.password})).status>=400);
  assert.ok((await regular.timeout(3000).emitWithAck('entry:set',{paused:true,revision:0})).ok);
  console.log('PASS transfer, old owner denied, live manager revoked, remaining host in control');
  await stop();
  await start();
  admin = await signIn(credentials.adminEmail,credentials.password);
  bob.cookie=await signIn(bob.email,bob.password);
  assert.equal((await rooms(bob))[0].roomId,roomId);
  assert.ok((await directory()).accounts.find(x=>x.id===lead.id).disabled);
  assert.ok((await directory()).audit.some(x=>x.action==='transfer'));
  console.log('PASS department roles, handover and revocation persist across restart');
} finally {
  await stop();
  rmSync(dir,{recursive:true,force:true});
}
