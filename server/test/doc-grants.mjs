import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GRANT_MAX_MS, findGrant, grantActive, hashToken, newGrantToken, normalizeGrant } from '../dist/docGrants.js';

const NOW = Date.UTC(2027, 3, 1, 9, 0, 0);
const hour = 3600_000;

test('RP-35 a grant is a random token kept only as a hash, with a bounded lifetime', () => {
  const token = newGrantToken();
  assert.equal(token.length, 48);
  assert.notEqual(token, newGrantToken());
  const hash = hashToken(token);
  assert.equal(hash.length, 64);
  assert.ok(!hash.includes(token), 'the token itself is not stored');
  const grant = { id: 'g1', to: 'an@example.test', tokenHash: hash, expiresAt: NOW + hour, createdAt: NOW };
  assert.equal(grantActive(grant, NOW), true);
  assert.equal(grantActive(grant, NOW + hour - 1), true);
  assert.equal(grantActive(grant, NOW + hour), false, 'expiry is exclusive');
  assert.equal(grantActive({ ...grant, revokedAt: NOW + 10 }, NOW + 20), false, 'a revoked grant is never active');
  assert.deepEqual(normalizeGrant({ to: ' an@example.test ', expiresAt: NOW + hour }, NOW), { to: 'an@example.test', expiresAt: NOW + hour });
  assert.equal(normalizeGrant({ expiresAt: NOW }, NOW), null, 'must end in the future');
  assert.equal(normalizeGrant({ expiresAt: NOW + GRANT_MAX_MS + 1 }, NOW), null, 'never longer than 90 days');
  assert.equal(normalizeGrant({ expiresAt: 'tomorrow' }, NOW), null);
  assert.equal(normalizeGrant(null, NOW), null);
  assert.equal(normalizeGrant({ to: 'a\u0000b', expiresAt: NOW + hour }, NOW), null);
});

test('RP-35 an expired, revoked or wrong token cannot download and an invite code is not a token', () => {
  const token = newGrantToken();
  const grants = [{ id: 'g1', to: '', tokenHash: hashToken(token), expiresAt: NOW + hour, createdAt: NOW }];
  assert.equal(findGrant(grants, token, NOW).ok, true);
  assert.deepEqual(findGrant(grants, token, NOW + hour), { ok: false, reason: 'expired' });
  assert.deepEqual(findGrant(grants, newGrantToken(), NOW), { ok: false, reason: 'unknown' });
  assert.deepEqual(findGrant(grants, 'ABCD2345', NOW), { ok: false, reason: 'unknown' }, 'a room invite code is too short to be a token and never matches');
  assert.deepEqual(findGrant(grants, '', NOW), { ok: false, reason: 'unknown' });
  assert.deepEqual(findGrant(undefined, token, NOW), { ok: false, reason: 'unknown' });
  const revoked = [{ ...grants[0], revokedAt: NOW + 5 }];
  assert.deepEqual(findGrant(revoked, token, NOW + 10), { ok: false, reason: 'revoked' });

  const src = readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const start = src.indexOf('RP-34/35: private documents');
  const block = src.slice(start, src.indexOf("if (method === 'DELETE' && path.startsWith('/api/rooms/'))"));
  assert.ok(block.includes("searchParams.get('grant')"), 'only the grant query parameter is read');
  assert.ok(block.includes('findGrant(doc.grants, grantToken, Date.now())'), 'checked at download time, on every request');
  assert.ok(block.includes("found.reason === 'expired' ? 410"), 'an expired grant is refused with 410');
  assert.ok(block.includes("found.reason === 'revoked' ? 403"), 'a revoked grant is refused with 403');
  assert.ok(block.includes('if (!canHost(s, room)) return sendJson(res, 403'), 'the host can still manage grants');
  assert.ok(block.includes("grant.revokedAt = Date.now()"), 'revoking stamps the grant');
  assert.ok(block.includes("hashToken(token)"), 'only the hash is stored');
  assert.ok(!/inviteCode|activeInvite|inviteEvents/.test(block), 'the block never reads an invite code');
  assert.ok(!block.includes('tokenHash: token'), 'the raw token is never stored');
});
