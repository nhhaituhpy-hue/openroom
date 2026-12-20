// Run against an isolated dev server, never a configured deployment.
import assert from 'node:assert/strict';
import {io} from 'socket.io-client';
const base = `http://127.0.0.1:${Number(process.env.PORT || 3000)}`;
let cookie = '';
async function api(path, data) {
  const res = await fetch(base + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { origin: base, 'X-OpenRoom': '1', cookie, 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  assert.ok(res.ok, `HTTP ${res.status} at ${path}`);
  if (path === 'auth/verify-otp') cookie = res.headers.get('set-cookie')?.split(';')[0];
  return res.json();
}
const email = 'review@example.test';
const otp = await api('auth/request-otp', { email });
await api('auth/verify-otp', { email, code: otp.debugCode });
assert.ok(cookie);
const {roomId,inviteCode}=await api('rooms',{name:'Break QA'});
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
 assert.equal((await req(host,'meeting:pause',{until})).clock.pause.until,until);
 assert.equal((await req(host,'createTransport',{direction:'send'})).error,'on-break');
 assert.equal((await req(host,'produce',{})).error,'on-break');
 assert.equal((await req(late,'join',join)).clock.pause.until,until);
 assert.equal((await req(guest,'meeting:resume',{})).error,'forbidden');
 assert.equal((await api('rooms')).rooms.find(r=>r.roomId===roomId).clock.pause.until,until);
 assert.equal((await req(host,'meeting:resume',{})).clock.round,2);
 assert.equal((await req(host,'meeting:resume',{})).error,'invalid-break');
 assert.equal((await req(host,'createTransport',{direction:'send'})).ok,true);
 console.log('PASS: access checks, media gates, late join, resume, stale action');
} finally {host.close();guest.close();late.close()}
