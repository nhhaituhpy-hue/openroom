import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';

const file = path.join(config.dataDir, 'mail.vault');
const purpose = Buffer.from('openroom:resend:v1');

// Legacy Resend bootstrap: read-only after upgrade.
export function mailKey(): string {
  if (config.resendApiKey) return config.resendApiKey;
  if (!/^[a-f0-9]{64}$/.test(config.mailVaultKey)) return '';
  try {
    const data = readPrivate(file);
    if (!data || data.length <= 28) return '';
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(config.mailVaultKey, 'hex'), data.subarray(0, 12));
    decipher.setAAD(purpose);
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch { return ''; } // Fail closed; recovery belongs to the operator.
}

// The original mail.vault is never overwritten by the dashboard. Even 'none'
// is an explicit override: disabling mail must not reactivate older credentials.
export type SavedMail =
  | { provider: 'none' }
  | { provider: 'resend'; from: string; apiKey: string }
  | { provider: 'smtp'; from: string; host: string; port: 465 | 587; user: string; password: string };

const settings = path.join(config.dataDir, 'mail-settings.vault');
const localKey = path.join(config.dataDir, 'mail-settings.key');
const settingsPurpose = Buffer.from('openroom:mail-settings:v1');

function settingsKey(create: boolean): Buffer {
  if (config.mailVaultKey) {
    if (!/^[a-f0-9]{64}$/i.test(config.mailVaultKey)) throw new Error('Invalid mail vault key');
    return Buffer.from(config.mailVaultKey, 'hex');
  }
  const key = readPrivate(localKey);
  if (key?.length === 32) return key;
  if (key || !create) throw new Error('Mail vault locked');
  const fresh = randomBytes(32);
  writePrivate(localKey, fresh);
  return fresh;
}

export function readMailSettings(): SavedMail | undefined {
  const data = readPrivate(settings);
  if (!data) return;
  const decipher = createDecipheriv('aes-256-gcm', settingsKey(false), data.subarray(0, 12));
  decipher.setAAD(settingsPurpose);
  decipher.setAuthTag(data.subarray(12, 28));
  const plain = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]);
  const value = JSON.parse(plain.toString('utf8'));
  if (!['smtp', 'resend', 'none'].includes(value?.provider)) throw new Error('Invalid mail settings');
  return value;
}

// Single-writer store: no yield between the two private atomic replacements.
// Preserve the original bytes on failure, including a previous off override.
export function saveMailSettings(value: SavedMail, commitSender?: () => void): void {
  const previous = readPrivate(settings);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', settingsKey(!previous), nonce);
  cipher.setAAD(settingsPurpose);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  writePrivate(settings, Buffer.concat([nonce, cipher.getAuthTag(), encrypted]));
  try { commitSender?.(); }
  catch (error) {
    if (previous) writePrivate(settings, previous);
    else fs.unlinkSync(settings);
    throw error;
  }
}
