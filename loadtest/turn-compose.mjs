// Validate Compose with synthetic inputs only; never read the operator's .env.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'turn-compose-'));
const secret = randomBytes(32).toString('hex');
const env = { PATH: process.env.PATH, HOME: dir };
function render(...args) {
  const command = process.env.COMPOSE_BIN ? [process.env.COMPOSE_BIN] : ['docker', 'compose'];
  const result = spawnSync(command[0], [...command.slice(1), ...args, 'config', '--format', 'json'], {
    cwd: dir, env, encoding: 'utf8',
  });
  assert.equal(result.status, 0, 'Compose config failed');
  return JSON.parse(result.stdout).services;
}
try {
  copyFileSync('docker-compose.yml', join(dir, 'docker-compose.yml'));
  const base = 'ANNOUNCED_IP=203.0.113.10\nRTC_MIN_PORT=53300\nRTC_MAX_PORT=53340\n';
  writeFileSync(join(dir, '.env'), base);
  assert.deepEqual(Object.keys(render()).sort(), ['client', 'server']);
  writeFileSync(join(dir, '.env'), base + `TURN_SHARED_SECRET=${secret}\nUNRELATED=private\n`);
  const { server, client, coturn } = render('--profile', 'turn');
  assert.ok(coturn, 'turn profile adds coturn');
  assert.ok(server.environment.TURN_SHARED_SECRET === secret && coturn.environment.TURN_SHARED_SECRET === secret);
  assert.ok(!JSON.stringify(client).includes(secret) && !JSON.stringify(coturn.entrypoint).includes(secret));
  assert.ok(!coturn.environment.UNRELATED && !coturn.command);
  assert.equal(coturn.network_mode, 'host');
  assert.match(coturn.image, /^coturn\/coturn:.*@sha256:[a-f0-9]{64}$/);
  // Exercise the real entrypoint with a private directory standing in for the
  // container tmpfs and a dry-run check in place of the daemon.
  const entry = 'coturn/start.sh';
  const script = readFileSync(entry, 'utf8').replaceAll('/tmp/', `${dir}/`);
  writeFileSync(join(dir, 'turnserver'), `#!/bin/sh
    set -eu
    test "$#" = 2 && test "$1" = -c && test -z "\${TURN_SHARED_SECRET:-}" || exit 2
    test "$(stat -c %a "$2")" = 600
    grep -qx use-auth-secret "$2"
    grep -qx 'static-auth-secret=[0-9a-f]\\{64\\}' "$2"
    grep -qx 'allowed-peer-ip=203.0.113.10' "$2"
    grep -qx 'external-ip=203.0.113.10/10.0.0.2' "$2"
    grep -qx 'denied-peer-ip=0.0.0.0-255.255.255.255' "$2"
  `, { mode: 0o700 });
  const testEnv = { ...env, ...coturn.environment, PATH: `${dir}:${env.PATH}`, TURN_LISTEN_IP: '10.0.0.2' };
  const valid = spawnSync('sh', [], { input: script, env: testEnv, encoding: 'utf8' });
  assert.equal(valid.status, 0, 'valid NAT configuration');
  assert.ok(!valid.stdout && !valid.stderr);
  for (const overrides of [
    { TURN_SHARED_SECRET: '' }, { TURN_SHARED_SECRET: 'x'.repeat(64) }, { TURN_SHARED_SECRET: secret + '\nno-auth' },
    { ANNOUNCED_IP: '1.2.3.999' }, { TURN_LISTEN_IP: '0.0.0.0' }, { TURN_LISTEN_IP: '1.2.3.4\nno-auth' },
    { RTC_MIN_PORT: '50020', RTC_MAX_PORT: '50300' }, { TURN_URLS: 'turn:other.test' },
  ]) {
    const result = spawnSync('sh', [], { input: script, env: { ...testEnv, ...overrides }, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.ok(!result.stderr.includes(secret) && !result.stdout.includes(secret));
  }
  console.log('PASS: opt-in profile, environment isolation and startup validation');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
