import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';
import { store } from './store.js';
import { localUrlShape } from './localAsr.js';

export type AISettings = {
  enabled:boolean; transcriptionModel:'gpt-transcribe'; summaryModel:'gpt-5.4-mini'|'gpt-5.5';
  maxMinutes:number; language:'vi'|'en'; revision:string; apiKey?:string;
  /** RP-49: optional self-hosted recognizer base URL (local network only). */
  localAsrUrl?:string;
  /** RP-50: optional self-hosted chat model for summarising transcribed text. */
  localLlmUrl?:string;
  localLlmModel?:string;
};
const defaults: AISettings = {
  enabled:false, transcriptionModel:'gpt-transcribe', summaryModel:'gpt-5.4-mini',
  maxMinutes:120, language:'vi', revision:'initial',
};
const vault = path.join(config.dataDir,'ai-settings.vault');
const keyFile = path.join(config.dataDir,'ai-settings.key');
// Local encryption separates the secret from the normal admin configuration.
// A full data-directory backup contains both files; protect it accordingly.
function key(create:boolean) {
  const found = readPrivate(keyFile);
  if (found?.length === 32) return found;
  if (found || !create) throw new Error('storage');
  const fresh = randomBytes(32);
  writePrivate(keyFile,fresh);
  return fresh;
}
function purpose() { return Buffer.from(`openroom:ai:v1:${store.data.admin.setupAt}`); }
function valid(s: Record<string,unknown>): s is AISettings {
  return typeof s.enabled === 'boolean' && s.transcriptionModel === 'gpt-transcribe' &&
    (s.summaryModel === 'gpt-5.4-mini' || s.summaryModel === 'gpt-5.5') &&
    (s.language === 'vi' || s.language === 'en') && typeof s.revision === 'string' &&
    typeof s.maxMinutes === 'number' && Number.isInteger(s.maxMinutes) && s.maxMinutes >= 1 && s.maxMinutes <= 480 &&
    (s.apiKey === undefined || (typeof s.apiKey === 'string' && /^sk-[a-zA-Z0-9_-]{20,500}$/.test(s.apiKey))) &&
    (s.localAsrUrl === undefined || (typeof s.localAsrUrl === 'string' && localUrlShape(s.localAsrUrl).ok)) &&
    (s.localLlmUrl === undefined || (typeof s.localLlmUrl === 'string' && localUrlShape(s.localLlmUrl).ok)) &&
    (s.localLlmModel === undefined || (typeof s.localLlmModel === 'string' && /^[A-Za-z0-9._:\/-]{1,100}$/.test(s.localLlmModel))) &&
    (!s.enabled || !!s.apiKey || !!s.localAsrUrl);
}
export function readAI(): AISettings {
  const bytes = readPrivate(vault);
  if (!bytes) return {...defaults};
  const cipher = createDecipheriv('aes-256-gcm',key(false),bytes.subarray(0,12));
  cipher.setAAD(purpose());
  cipher.setAuthTag(bytes.subarray(12,28));
  const data = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString());
  if (!valid(data)) throw new Error('storage');
  return data;
}
export function aiSettings() {
  const {apiKey,...settings} = readAI();
  return {...settings,hasKey:!!apiKey};
}
export function saveAI(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid');
  const {removeKey,...next} = input as Record<string,unknown>;
  if (next.localAsrUrl === '') delete next.localAsrUrl;
  if (next.localLlmUrl === '') delete next.localLlmUrl;
  if (next.localLlmModel === '') delete next.localLlmModel;
  if (!Object.keys(next).every(k => Object.hasOwn(defaults,k) || k === 'apiKey' || k === 'localAsrUrl' || k === 'localLlmUrl' || k === 'localLlmModel') || !valid(next) ||
      (removeKey !== undefined && (removeKey !== true || next.apiKey || (next.enabled && !next.localAsrUrl)))) throw new Error('invalid');
  const old = readAI();
  if (next.revision !== old.revision) throw new Error('stale');
  if (!removeKey) next.apiKey ??= old.apiKey;
  if (next.enabled && !next.apiKey && !next.localAsrUrl) throw new Error('invalid');
  next.revision = randomUUID();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key(true),nonce);
  cipher.setAAD(purpose());
  const sealed = Buffer.concat([cipher.update(JSON.stringify(next)),cipher.final()]);
  writePrivate(vault,Buffer.concat([nonce,cipher.getAuthTag(),sealed]));
  return aiSettings();
}
