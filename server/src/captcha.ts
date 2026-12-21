import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { createChallenge, randomInt, verifySolution, type Challenge as Altcha } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import type { ProtectionSettings } from './protectionSettings.js';

type Context = {roomId:string; inviteCode:string; hostname:string};
type Turnstile = {id:string; provider:'turnstile'; siteKey:string; action:'openroom_join'; cData:string};
export type Challenge = {id:string; provider:'altcha'; challenge:Altcha} | Turnstile;
type Active = Context & {revision:string; expires:number; issued:Challenge};
// A socket is never strongly retained. A bounded expiry index also drops
// challenges for idle or disconnected sockets without a timer per request.
const ids = new WeakMap<object,string>();
const active = new Map<string,Active>();
const busy = new WeakSet<object>();
const attempts = new WeakMap<object,{until:number; count:number}>();
const capacity = 1024;
const maxConcurrent = 16;
let generating = 0;
let verifying = 0;
const ttl = 120_000;
// Single-process, ephemeral proofs. Separate signature keys let ALTCHA verify
// the answer via HMAC without running a client-selected KDF on the server.
const signing = {
  hmacSignatureSecret:randomBytes(32).toString('hex'),
  hmacKeySignatureSecret:randomBytes(32).toString('hex'),
};

function take(socket:object): Active | undefined {
  const id = ids.get(socket);
  if (!id) return;
  const entry = active.get(id);
  ids.delete(socket);
  active.delete(id);
  return entry;
}

export function discardCaptcha(socket:object): void { take(socket); }

export function hasChallenge(socket:object): boolean {
  const id = ids.get(socket);
  const entry = id && active.get(id);
  if (entry && Date.now() < entry.expires) return true;
  take(socket);
  return false;
}

export async function issueCaptcha(socket:object, context:Context, settings:ProtectionSettings): Promise<Challenge> {
  const now = Date.now();
  const budget = attempts.get(socket);
  if (busy.has(socket) || (budget && now < budget.until && budget.count >= 5) ||
      !context.roomId || !context.inviteCode || context.roomId.length > 256 || context.inviteCode.length > 256 ||
      context.hostname.length > 253) throw new Error('captcha-unavailable');
  if (!budget || now >= budget.until) attempts.set(socket, {until:now + 60_000, count:1});
  else budget.count++;
  take(socket);
  for (const [id, entry] of active) {
    if (entry.expires > now) break;
    active.delete(id);
  }
  if (active.size + generating >= capacity || generating >= maxConcurrent) throw new Error('captcha-unavailable');
  const expires = now + ttl;
  const {roomId, inviteCode, hostname} = context;
  const {revision} = settings;
  busy.add(socket);
  generating++;
  try {
    const issued = settings.provider === 'altcha' ? await makeAltcha(expires) : makeTurnstile(settings,hostname);
    if (Date.now() >= expires) throw new Error('captcha-unavailable');
    ids.set(socket,issued.id);
    active.set(issued.id, {roomId, inviteCode, hostname, revision, expires, issued});
    return structuredClone(issued);
  } catch {
    take(socket);
    throw new Error('captcha-unavailable');
  } finally {
    busy.delete(socket);
    generating--;
  }
}

async function makeAltcha(expires:number): Promise<Challenge> {
  const challenge = await createChallenge({
    algorithm:'PBKDF2/SHA-256', cost:5000, counter:randomInt(10000,5000),
    expiresAt:new Date(expires), deriveKey, ...signing,
  });
  return {id:randomUUID(), provider:'altcha', challenge};
}

function makeTurnstile(settings:ProtectionSettings, hostname:string): Turnstile {
  if (settings.provider !== 'turnstile' || !settings.siteKey || !settings.secret || !hostname) {
    throw new Error('captcha-unavailable');
  }
  return {id:randomUUID(), provider:'turnstile', siteKey:settings.siteKey, action:'openroom_join', cData:randomUUID()};
}

async function checkAltcha(challenge:Altcha, token:string): Promise<boolean> {
  if (token.length > 4096) return false;
  const decoded = Buffer.from(token,'base64');
  if (decoded.toString('base64') !== token) return false;
  const payload = JSON.parse(decoded.toString());
  if (!isDeepStrictEqual(payload?.challenge,challenge)) return false;
  const {counter,derivedKey} = payload.solution;
  if (!Number.isInteger(counter) || counter < 5000 || counter > 10000 ||
      typeof derivedKey !== 'string' || !/^[0-9a-f]{64}$/.test(derivedKey)) return false;
  const result = await verifySolution({challenge, solution:{counter,derivedKey}, deriveKey, ...signing});
  return result.verified;
}

async function checkTurnstile(issued:Turnstile, hostname:string, settings:ProtectionSettings, token:string): Promise<boolean> {
  if (token.length > 2048 || !settings.secret || settings.siteKey !== issued.siteKey) return false;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(5000),
    body:new URLSearchParams({secret:settings.secret, response:token}),
  });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel();
    return false;
  }
  // Bound decoded bytes, including compressed or chunked provider responses.
  const reader = res.body.getReader();
  const bytes = Buffer.alloc(16384);
  let length = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (length + value.length > bytes.length) {
      await reader.cancel();
      return false;
    }
    bytes.set(value,length);
    length += value.length;
  }
  const result = JSON.parse(bytes.toString('utf8',0,length));
  return result?.success === true && result.hostname === hostname &&
    result.action === issued.action && result.cdata === issued.cData;
}

export async function verifyCaptcha(socket:object, context:Context, settings:ProtectionSettings,
  id:unknown, token:unknown): Promise<boolean> {
  // Consume synchronously, even on malformed responses or overload.
  const entry = take(socket);
  if (!entry || verifying >= maxConcurrent || entry.issued.id !== id || typeof token !== 'string' || !token ||
      Date.now() >= entry.expires || entry.roomId !== context.roomId || entry.inviteCode !== context.inviteCode ||
      entry.hostname !== context.hostname || entry.revision !== settings.revision || entry.issued.provider !== settings.provider) return false;
  busy.add(socket);
  verifying++;
  try {
    const valid = entry.issued.provider === 'altcha'
      ? await checkAltcha(entry.issued.challenge,token)
      : await checkTurnstile(entry.issued,entry.hostname,settings,token);
    return valid && Date.now() < entry.expires;
  } catch {
    return false;
  } finally {
    verifying--;
    busy.delete(socket);
  }
}
