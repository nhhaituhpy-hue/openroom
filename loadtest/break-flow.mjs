// Run against an isolated dev server, never a configured deployment.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {io} from 'socket.io-client';
import {once} from 'node:events';
const base = `http://127.0.0.1:${Number(process.env.PORT || 3000)}`;
let cookie = '';
async function api(path, data, auth = cookie, expected = 200) {
  const res = await fetch(base + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin: base, 'X-OpenRoom': '1', cookie: auth, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  assert.equal(res.status, expected, `HTTP ${res.status} at ${path}`);
  if (path === 'auth/verify-otp') return res.headers.get('set-cookie')?.split(';')[0];
  return res.json();
}
async function login(email) {
  const otp = await api('auth/request-otp', { email }, '');
  const session = await api('auth/verify-otp', { email, code: otp.debugCode }, '');
  assert.ok(session);
  return session;
}
cookie = await login('review@example.test');
const scheduledAt = Date.now()+3600000;
const {roomId,inviteCode}=await api('rooms',{name:'Break QA', scheduledAt, publicSchedule:true});
const host=io(base, { extraHeaders: { cookie, origin: base } }), guest=io(base), late=io(base);
const req=(socket,event,data)=>socket.timeout(1800).emitWithAck(event,data);
try {
 const info=await req(host,'join',{roomId,role:'host',displayName:'Host'});
 assert.ok(info.clock?.since,'join returns running clock');
 const join={inviteCode,displayName:'Anh'};
 assert.ok((await req(guest,'join',join)).ok);
 assert.equal((await req(guest,'meeting:pause',{})).error,'forbidden');
 assert.equal((await req(host,'meeting:pause',{until:1000})).error,'invalid-break');
 const until=Date.now()+7200000;
 const reason = '<b>Preparing materials</b>';
 const update = once(guest,'meeting:state',{signal:AbortSignal.timeout(3000)});
 const paused = (await req(host,'meeting:pause',{until,reason})).clock.pause;
 assert.equal(paused.until,until);
 assert.equal(paused.reason,reason);
 assert.equal((await update)[0].pause.reason, reason);
 const board = await api(`schedule?from=${scheduledAt-1}&to=${scheduledAt+1}`,undefined,'');
 assert.ok(board.events.some(event => event.name === 'Break QA'));
 assert.ok(!JSON.stringify(board).includes(reason));
 assert.ok(!JSON.stringify(await api('invites/'+inviteCode,undefined,'')).includes(reason));
 assert.equal((await req(host,'createTransport',{direction:'send'})).error,'on-break');
 assert.equal((await req(host,'produce',{})).error,'on-break');
 assert.deepEqual((await req(late,'join',join)).clock.pause,paused);
 assert.equal((await req(guest,'meeting:resume',{})).error,'forbidden');
 assert.equal((await api('rooms')).rooms.find(r=>r.roomId===roomId).clock.pause.until,until);
 assert.equal((await req(host,'meeting:resume',{})).clock.round,2);
 assert.equal((await req(host,'meeting:resume',{})).error,'invalid-break');
 assert.equal((await req(host,'createTransport',{direction:'send'})).ok,true);
 console.log('PASS: access checks, media gates, late join, resume, stale action');
 const check = 'a'.repeat(64); // public fixture commitment, not a media key
 assert.equal((await api('rooms',{e2ee:'bad'},cookie,400)).error,'invalid-e2ee');
 const create = {name:'Protected',e2ee:check};
 const secure = await api('rooms',create);
 assert.ok(secure.ok && secure.roomId && secure.inviteCode);
 // The first response might be lost after the server has saved the room.
 const retry = await api('rooms',create);
 assert.ok(isDeepStrictEqual(retry,secure),'protected retry returns the exact original room and invite');
 for (const change of [{name:'Different'},{description:'Different'},{scheduledAt:Date.now()+60000}]) {
   const conflict = await api('rooms',{...create,...change},cookie,409);
   assert.ok(isDeepStrictEqual(conflict,{error:'e2ee-conflict'}),'changed metadata must not reuse the commitment');
 }
 const other = await login('other@example.test');
 const denied = await api('rooms',create,other,409);
 assert.ok(isDeepStrictEqual(denied,{error:'e2ee-conflict'}),'another host cannot recover the invite');
 assert.equal((await api('rooms')).rooms.filter(r=>r.e2ee===check).length,1,'no duplicate protected room');
 console.log('PASS: protected create retry returns the same room without duplication');
 assert.equal((await api('invites/'+secure.inviteCode)).e2ee,check);
 const testGuest=io(base), testHost=io(base,{extraHeaders:{cookie,origin:base}});
 try {
   const payload={displayName:'Listener',inviteCode:secure.inviteCode};
   assert.equal((await req(testGuest,'join',payload)).error,'e2ee-required');
   const owner={displayName:'Owner',role:'host',roomId:secure.roomId};
   assert.equal((await req(testHost,'join',{...owner,e2ee:'b'.repeat(64)})).error,'e2ee-required');
   assert.equal((await req(testHost,'join',{...owner,e2ee:check})).e2ee,check);
   assert.equal((await req(testGuest,'join',{...payload,e2ee:check})).canSpeak,false);
   console.log('PASS: protected host and guest mode negotiation');
 } finally { testGuest.close(); testHost.close(); }
} finally {host.close();guest.close();late.close()}
