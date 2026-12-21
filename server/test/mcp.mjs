import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

const dir = mkdtempSync(join(tmpdir(), 'openroom-mcp-'));
Object.assign(process.env, { DATA_DIR: dir, LOG_OTP: '0', SETUP_LOCKED: '0', SMTP_HOST: '', RESEND_API_KEY: '', MCP_PUBLIC_ORIGIN: '' });
const { handleApi } = await import('../dist/httpApi.js');
const server = createServer(async (req, res) => {
  if (!await handleApi(req, res, { getRoom: () => undefined })) {
    res.writeHead(404); res.end('{}');
  }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });
const origin = `http://127.0.0.1:${server.address().port}`;
const endpoint = new URL('/mcp', origin);
let cookie = '';
function admin(path, data, method = data ? 'POST' : 'GET') {
  return fetch(origin + '/api/admin/' + path, { method, headers: { origin, cookie, 'Content-Type': 'application/json',
    'X-OpenRoom': '1' }, body: data ? JSON.stringify(data) : undefined });
}
async function issue(scopes) {
  const r = await admin('keys', { name: 'Teaching assistant', scopes, expiresAt: Date.now() + 3600000 });
  assert.ok(r.ok, `create API key: ${r.status}`);
  assert.match(r.headers.get('cache-control'), /no-store/);
  const key = await r.json();
  assert.ok(key.secret && key.key.id);
  return key;
}
async function connect(t, secret, mode) {
  const client = new Client({ name: 'openroom-integration', version: '1.0.0' }, { versionNegotiation: { mode }, logger: {} });
  t.after(() => client.close());
  const transport = new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: `Bearer ${secret}` } } });
  await client.connect(transport);
  return client;
}
const scopes = ['rooms:read', 'rooms:write', 'invites:write'];
test('administrator issues a scoped key and a real Streamable HTTP client discovers only allowed tools', async t => {
  const r = await admin('setup', { name: 'Teacher', adminEmail: 'teacher@example.com', password: randomBytes(24).toString('hex') });
  assert.equal(r.status, 200);
  cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(endpoint, { headers: { cookie } })).status, 401);
  const { secret } = await issue(['rooms:read']);
  const client = await connect(t, secret, { pin: '2026-07-28' });
  assert.deepEqual((await client.listTools()).tools.map(t => t.name).sort(), ['rooms_get', 'rooms_list', 'rooms_status']);
});

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError && result.structuredContent, `unexpected failure: ${name}`);
  return result;
}
async function denied(client, name, args = {}) {
  let rejected = false;
  try { rejected = (await client.callTool({ name, arguments: args })).isError === true; }
  catch { rejected = true; }
  assert.ok(rejected, `not denied: ${name}`);
}
const future = hours => new Date(Date.now() + hours * 3600000).toISOString();
const raw = (secret, extra = {}) => fetch(endpoint, { method: 'POST', headers: { authorization: `Bearer ${secret}`,
  'content-type': 'application/json', accept: 'application/json, text/event-stream', ...extra },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }) });

test('modern MCP: schedule, decode guest QR, reschedule, rotate and cancel; isolate scopes and browser APIs', async t => {
  const { secret, key } = await issue(scopes);
  const client = await connect(t, secret, { pin: '2026-07-28' });
  const { tools } = await client.listTools();
  const create = tools.find(t => t.name === 'rooms_create');
  assert.match(create.description, /create a room/i);
  assert.doesNotMatch(create.inputSchema.properties.audience.description, /\bclass\b/i);
  assert.deepEqual(tools.map(t => t.name).sort(),
    ['invites_get','invites_rotate','rooms_cancel','rooms_create','rooms_get','rooms_list','rooms_reschedule','rooms_status']);
  const scheduledAt = future(1);
  const data = { name: 'Vật lý 10', scheduledAt, durationMinutes: 45, waitingRoom: true, inviteExpiresAt: future(8) };
  await denied(client, 'rooms_create', { ...data, hostEmail: 'other@example.com' });
  await denied(client, 'rooms_create', { ...data, scheduledAt: 'tomorrow' });
  const created = (await call(client, 'rooms_create', data)).structuredContent;
  const ref = { roomId: created.roomId };
  assert.equal(created.durationMinutes, 45);
  assert.equal(created.scheduledAt, scheduledAt);
  assert.equal(created.waitingRoom, true);
  assert.equal(created.status, 'scheduled');
  assert.ok(!('inviteCode' in created));
  const invite = await call(client, 'invites_get', ref);
  const { inviteUrl, inviteCode } = invite.structuredContent;
  const png = PNG.sync.read(Buffer.from(invite.content.find(c => c.type === 'image').data, 'base64'));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded?.data === inviteUrl && inviteUrl === `${origin}/?invite=${inviteCode}`);
  const lookup = code => fetch(origin + '/api/invites/' + code);
  assert.equal((await (await lookup(inviteCode)).json()).waitingRoom, true);
  const limited = await issue(['rooms:read']);
  const read = await connect(t, limited.secret, 'legacy');
  const listing = await call(read, 'rooms_list');
  assert.equal(listing.structuredContent.total, 1);
  for (const result of [listing, await call(read,'rooms_get',ref), await call(read,'rooms_status',ref)]) {
    assert.ok(!JSON.stringify(result).includes(inviteCode) && !JSON.stringify(result).includes('teacher@example.com'));
  }
  for (const name of ['rooms_cancel', 'invites_get', 'invites_rotate', 'admin_config', 'api_keys']) await denied(read,name,ref);
  await denied(read, 'rooms_create', data);
  assert.equal((await call(read,'rooms_list')).structuredContent.total, 1);
  assert.equal((await fetch(origin + '/api/admin/keys', { headers: { authorization: `Bearer ${secret}` } })).status, 401);
  const next = future(2);
  assert.equal((await call(client,'rooms_reschedule',{...ref, scheduledAt:next})).structuredContent.scheduledAt, next);
  const fresh = (await call(client,'invites_rotate',ref)).structuredContent;
  assert.ok(fresh.inviteCode !== inviteCode);
  assert.equal((await lookup(inviteCode)).status, 404);
  assert.equal((await lookup(fresh.inviteCode)).status, 200);
  await call(client,'rooms_cancel',ref);
  assert.equal((await lookup(fresh.inviteCode)).status, 404);
  assert.equal((await call(client,'rooms_list')).structuredContent.total, 0);
  const state = await (await admin('keys')).json();
  assert.ok(state.keys.find(k => k.id === key.id).lastUsedAt);
  assert.ok(state.audit.some(e => e.action === 'rooms_cancel' && e.result === 'denied'));
  assert.ok(state.audit.some(e => e.action === 'rooms_create' && e.result === 'ok' && e.roomId === ref.roomId));
  for (const value of [secret, limited.secret, inviteCode, fresh.inviteCode, 'digest',data.name]) assert.ok(!JSON.stringify(state).includes(value));
});

test('Bearer authorization on every request; invalid, rotated, revoked, expired and over-budget keys', async t => {
  const { secret, key } = await issue(['rooms:read']);
  const client = await connect(t, secret, 'auto');
  assert.equal((await raw(secret, {origin:'https://other.example.com'})).status,403);
  assert.equal((await raw(randomBytes(32).toString('base64url'))).status,401);
  const change = await (await admin(`keys/${key.id}/rotate`, {})).json();
  assert.ok(change.secret && change.secret !== secret);
  assert.equal((await raw(secret)).status,401);
  await assert.rejects(client.listTools());
  assert.equal((await raw(change.secret)).status,200);
  assert.ok((await admin(`keys/${change.key.id}`,undefined,'DELETE')).ok);
  assert.equal((await raw(change.secret)).status,401);
  const short = await issue(['rooms:read']);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 7200000);
  assert.equal((await raw(short.secret)).status,401);
  t.mock.restoreAll();
  for (let i=0;i<60;i++) assert.equal((await raw(short.secret)).status,200);
  assert.equal((await raw(short.secret)).status,429);
});

test('remote MCP pins guest links to HTTPS and rejects cross-origin or unconfigured hosts', async () => {
  const { secret } = await issue(scopes);
  const remote = 'https://room.example.com';
  const { request } = await import('node:http');
  const send = (host, extra = {}) => new Promise((resolve, reject) => {
    const r = request(endpoint, { method: 'POST', headers: { host, authorization: 'Bearer ' + secret,
      accept: 'application/json, text/event-stream', 'content-type': 'application/json', ...extra } }, res => {
      res.resume(); res.once('end', () => resolve(res.statusCode));
    });
    r.on('error',reject);
    r.end(JSON.stringify({jsonrpc:'2.0', method:'tools/list',id:5}));
  });
  assert.equal(await send('room.example.com'),403);
  process.env.MCP_PUBLIC_ORIGIN = remote;
  try {
    assert.equal(await send('room.example.com',{origin:remote}),200);
    assert.equal(await send('wrong.example.com',{'x-forwarded-host':'room.example.com'}),403);
    assert.equal(await send('room.example.com',{origin:'https://wrong.example.com'}),403);
    assert.equal((await raw(secret)).status,403);
  } finally { process.env.MCP_PUBLIC_ORIGIN = ''; }
});

test('publishing a schedule is opt-in, with separate explicit permission and no private meeting data', async t => {
  const start = Date.now() + 7200000;
  const scheduledAt = new Date(start).toISOString();
  const url = `${origin}/api/schedule?from=${start}&to=${start + 3600000}`;
  const old = await issue(['rooms:write']);
  const writer = await connect(t, old.secret, 'legacy');
  const data = { name: 'Parallel session', scheduledAt, audience: 'Class A', important: true,
    description: 'Internal note only', durationMinutes: 45 };
  await denied(writer, 'rooms_create', { ...data, publicSchedule: true });
  const privateRoom = (await call(writer, 'rooms_create', data)).structuredContent;
  assert.ok(!JSON.stringify(privateRoom).includes(data.description));
  const only = await admin('keys', {name:'Invalid grant',scopes:['schedule:publish'],expiresAt:Date.now()+3600000});
  assert.equal(only.status,400);
  const pub = await issue(['rooms:write','schedule:publish','invites:write']);
  const editor = await connect(t, pub.secret, { pin: '2026-07-28' });
  const args = {...data, audience:'Parents', publicSchedule:true};
  await denied(editor,'rooms_create',{...args,scheduledAt:undefined});
  await denied(editor,'rooms_create',{...args,audience:'private@example.com'});
  await denied(editor,'rooms_create',{...args,important:'true'});
  await denied(editor,'rooms_create',{...args,audience:'x'.repeat(161)});
  await denied(editor,'rooms_create',{...args,description:'x'.repeat(501)});
  const shared = (await call(editor,'rooms_create',args)).structuredContent;
  assert.equal(shared.publicSchedule,true);
  await denied(writer,'rooms_reschedule',{roomId:shared.roomId,scheduledAt:new Date(start+60000).toISOString()});
  const invite = (await call(editor,'invites_get',{roomId:shared.roomId})).structuredContent;
  const res = await fetch(url);assert.equal(res.status,200);
  assert.match(res.headers.get('cache-control'),/no-store/);
  const body = await res.text();
  for(const text of [data.description,data.audience,invite.inviteCode,invite.inviteUrl,shared.roomId,privateRoom.roomId,'teacher@example.com','invite','qrCode','hostEmail']) assert.ok(!body.includes(text));
  const value=JSON.parse(body);assert.deepEqual(Object.keys(value).sort(),['events','now']);
  assert.deepEqual(value.events,[{name:data.name,scheduledAt:start,durationMinutes:45,audience:'Parents',important:true}]);
  await call(editor,'rooms_cancel',{roomId:shared.roomId});
  assert.equal((await (await fetch(url)).json()).events.length,0);
  await call(writer,'rooms_cancel',{roomId:privateRoom.roomId});
});
