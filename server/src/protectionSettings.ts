import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';
import { store } from './store.js';

export type ProtectionSettings = {
  revision:string; enabled:boolean; burst:number; roomLimit:number; retrySeconds:number;
  mode:'off'|'auto'|'always'; provider:'altcha'|'turnstile'; siteKey:string; secret?:string;
};
const defaults: ProtectionSettings = {
  revision:'initial', enabled:true, burst:20, roomLimit:120, retrySeconds:2,
  mode:'auto', provider:'altcha', siteKey:'',
};
const vault = path.join(config.dataDir, 'protection-settings.vault');
const keyFile = path.join(config.dataDir, 'protection-settings.key');
const purpose = () => Buffer.from(`openroom:protection:v1:${store.data.admin.setupAt}`);

function invalid(field:string): never {
  throw Object.assign(new Error('invalid-protection'), {field});
}
function integer(value:unknown, min:number, max:number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}
function validate(s:Record<string,unknown>): asserts s is ProtectionSettings {
  if (!Object.keys(s).every(k => Object.hasOwn(defaults,k) || k === 'secret')) invalid('body');
  if (typeof s.revision !== 'string' || !s.revision || s.revision.length > 64) invalid('revision');
  if (typeof s.enabled !== 'boolean') invalid('enabled');
  if (!integer(s.burst,3,200)) invalid('burst');
  if (!integer(s.roomLimit,10,2000) || s.roomLimit < s.burst) invalid('roomLimit');
  if (!integer(s.retrySeconds,1,60)) invalid('retrySeconds');
  if (s.mode !== 'off' && s.mode !== 'auto' && s.mode !== 'always') invalid('mode');
  if (s.provider !== 'altcha' && s.provider !== 'turnstile') invalid('provider');
  // Disjoint lengths also prevent a pasted secret from becoming a public site key.
  if (typeof s.siteKey !== 'string' || (s.siteKey && !/^[A-Za-z0-9_-]{20,30}$/.test(s.siteKey))) invalid('siteKey');
  if (Object.hasOwn(s,'secret') && (typeof s.secret !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(s.secret))) invalid('secret');
}
function validateCredentials(s:ProtectionSettings) {
  if (!s.siteKey && (s.provider === 'turnstile' || s.secret)) invalid('siteKey');
  if (s.provider === 'turnstile' && !s.secret) invalid('secret');
}

// Single writer. Bound disk access even during a join flood or storage failure.
// Admin reads and writes always validate the on-disk pair, not a stale snapshot.
let cache: {setupAt:number; until:number; settings?:ProtectionSettings} | undefined;
let hadVault = false;
function remember(settings?:ProtectionSettings) {
  cache = {setupAt:store.data.admin.setupAt, until:performance.now() + 5000, settings};
  if (settings && settings.revision !== 'initial') hadVault = true;
}
function load() {
  try {
    const bytes = readPrivate(vault);
    // Even an orphan is evidence of prior configuration. Never treat its
    // later disappearance as a fresh installation in this process.
    if (bytes) hadVault = true;
    const key = readPrivate(keyFile);
    if (key) hadVault = true;
    if (!hadVault) {
      remember(defaults);
      return {settings:defaults, key};
    }
    if (!bytes || key?.length !== 32 || bytes.length > 4096) throw new Error('storage');
    const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0,12));
    cipher.setAAD(purpose());
    cipher.setAuthTag(bytes.subarray(12,28));
    const settings: Record<string,unknown> = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    validate(settings);
    validateCredentials(settings);
    if (settings.revision === 'initial') throw new Error('storage');
    remember(settings);
    return {settings, key};
  } catch {
    remember();
    throw new Error('storage');
  }
}

export function readProtection(): ProtectionSettings {
  if (!cache || cache.setupAt !== store.data.admin.setupAt || performance.now() >= cache.until) {
    return {...load().settings};
  }
  if (!cache.settings) throw new Error('storage');
  return {...cache.settings};
}

export function publicProtection(): Omit<ProtectionSettings,'secret'> & {hasSecret:boolean} {
  const {secret, ...settings} = load().settings;
  return {...settings, hasSecret:!!secret};
}

export function saveProtection(body:unknown): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('body');
  const {clearSecret, ...next} = body as Record<string,unknown>;
  if (Object.hasOwn(body,'clearSecret') && (clearSecret !== true || Object.hasOwn(next,'secret'))) invalid('clearSecret');
  validate(next);
  const {settings:old, key} = load();
  if (next.revision !== old.revision) throw new Error('stale-protection');
  if (!clearSecret && !Object.hasOwn(next,'secret') && old.secret) {
    if (next.siteKey !== old.siteKey) invalid('secret');
    next.secret = old.secret;
  }
  validateCredentials(next);
  try {
    next.revision = randomUUID();
    const nonce = randomBytes(12);
    const vaultKey = key ?? randomBytes(32);
    const cipher = createCipheriv('aes-256-gcm',vaultKey,nonce);
    cipher.setAAD(purpose());
    const sealed = Buffer.concat([cipher.update(JSON.stringify(next)), cipher.final()]);
    if (!key) writePrivate(keyFile,vaultKey);
    try {
      writePrivate(vault,Buffer.concat([nonce,cipher.getAuthTag(),sealed]));
    } catch (error) {
      // Only roll back the key written by this first save, never an existing pair.
      if (!key && !readPrivate(vault) && readPrivate(keyFile)?.equals(vaultKey)) fs.unlinkSync(keyFile);
      throw error;
    }
    remember(next);
  } catch {
    remember();
    throw new Error('storage');
  }
}
