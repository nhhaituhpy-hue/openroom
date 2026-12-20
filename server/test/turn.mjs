import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';

const secret = randomBytes(32).toString('hex');
const env = { TURN_SHARED_SECRET: secret, ANNOUNCED_IP: '203.0.113.10', ICE_TRANSPORT_POLICY: 'relay' };
for (const name of Object.keys(process.env)) {
  if (/^(TURN_|STUN_|RTC_)/.test(name)) delete process.env[name];
}
Object.assign(process.env, env);
const { config } = await import('../dist/config.js');
assert.equal(config.iceTransportPolicy, 'relay');
assert.equal(typeof config.transportIce, 'function', 'TURN credentials are issued at transport creation, not at startup');
const now = Date.now();
Date.now = () => now;
const transport = {};
const first = config.transportIce(transport);
assert.ok(!JSON.stringify([config, first]).includes(secret));
assert.equal(first.turnRefreshMs, 1_800_000);
const [server] = first.iceServers;
assert.deepEqual(server.urls, ['turn:203.0.113.10:3478?transport=udp', 'turn:203.0.113.10:3478?transport=tcp']);
assert.ok(/^\d+:[a-f0-9]{32}$/.test(server.username));
assert.equal(Number(server.username.split(':')[0]), Math.floor(now / 1000) + 3600);
assert.ok(server.credential === createHmac('sha1', secret).update(server.username).digest('base64'));
assert.ok(server.username !== config.transportIce({}).iceServers[0].username);
assert.ok(server.username === config.transportIce(transport).iceServers[0].username, 'early refresh cannot mint more credentials');
Date.now = () => now + first.turnRefreshMs;
const renewed = config.transportIce(transport).iceServers[0];
assert.ok(renewed.username !== server.username && renewed.credential !== server.credential);
assert.equal(Number(renewed.username.split(':')[0]), Math.floor(Date.now() / 1000) + 3600);

const { iceConfig } = await import('../dist/turn.js');
assert.equal(iceConfig({}).transportIce({}).iceServers, undefined);
assert.equal(iceConfig({}).iceTransportPolicy, 'all');
const fixed = { TURN_URLS: 'turn:relay.example.test', TURN_USERNAME: 'test', TURN_CREDENTIAL: randomBytes(12).toString('hex') };
assert.ok(iceConfig(fixed).transportIce({}).iceServers[0].credential === fixed.TURN_CREDENTIAL);
assert.equal(iceConfig(fixed).transportIce({}).turnRefreshMs, undefined);
assert.deepEqual(iceConfig({ STUN_URLS: 'stun:local.test' }).transportIce({}).iceServers?.[0].urls, ['stun:local.test']);
for (const invalid of [
  { ICE_TRANSPORT_POLICY: 'relay' }, { ...env, ICE_TRANSPORT_POLICY: 'Relay' },
  { ...env, ANNOUNCED_IP: '127.0.0.1' }, { ...env, ANNOUNCED_IP: '0.0.0.0' }, { ...env, ANNOUNCED_IP: '239.1.1.1' },
  { ...env, TURN_LISTEN_IP: 'invalid' }, { ...env, RTC_MIN_PORT: '49990', RTC_MAX_PORT: '50001' },
  { ...env, RTC_MIN_PORT: '3478' }, { ...env, RTC_MAX_PORT: '49000.5' },
  { ...env, RTC_MAX_PORT: '39000' }, { ...env, TURN_SHARED_SECRET: '' },
  { ...env, ANNOUNCED_IP: '' }, { ...env, ANNOUNCED_IP: 'host#fragment' },
  { ...env, TURN_SHARED_SECRET: 'short' }, { ...env, TURN_SHARED_SECRET: secret + '\nno-auth' },
  { ...env, ...fixed }, { ...env, STUN_URLS: 'stun:local.test' },
  { ...fixed, TURN_USERNAME: '' }, { ...fixed, TURN_CREDENTIAL: '' },
  { TURN_CREDENTIAL: fixed.TURN_CREDENTIAL }, { TURN_URLS: 'turn:local.test' },
  { STUN_URLS: 'stun:local.test', ICE_TRANSPORT_POLICY: 'relay' },
  ...['', 'https://invalid', 'turn://bad', 'turn:a@b', 'turn:a:0', 'turn:a:65536', 'turn:a:-1',
    'turn:999.2.3.4', 'turn:bad name', 'turn:a,', 'turn:a/path', 'turn:a?transport=tls', 'turns:a?transport=udp',
    'stun:local.test'].map(TURN_URLS => ({ ...fixed, TURN_URLS })),
]) assert.throws(() => iceConfig(invalid), e => !e.message.includes(secret) && !e.message.includes(fixed.TURN_CREDENTIAL));
const custom = { ...env, TURN_URLS: 'turn:local.test, turns:[2001:db8::1]:5349?transport=tcp', TURN_TTL_SECONDS: '600' };
assert.equal(iceConfig(custom).transportIce({}).turnRefreshMs, 300_000);
for (const seconds of ['0', '59', '299', '3601', '300.5', '300s', '1e3', ' 600']) {
  assert.throws(() => iceConfig({ ...env, TURN_TTL_SECONDS: seconds }));
}
assert.throws(() => iceConfig({ TURN_TTL_SECONDS: '600' }));
console.log('PASS: TURN REST issuance, expiry, refresh, legacy settings and invalid configuration');
