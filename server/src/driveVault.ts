import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';

const file = path.join(config.dataDir, 'drive.vault');

export function oauthReady(): boolean {
  return !!config.driveClientId && !!config.driveClientSecret && /^[a-f0-9]{64}$/i.test(config.driveVaultKey);
}

function key(): Buffer {
  if (!oauthReady()) throw new Error('Drive OAuth not configured');
  return Buffer.from(config.driveVaultKey, 'hex');
}

// AES-256-GCM: 12-byte nonce | 16-byte tag | ciphertext. Bind to the OAuth client.
export function saveRefreshToken(token: string): void {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), nonce);
  cipher.setAAD(Buffer.from(config.driveClientId));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  writePrivate(file, Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]));
}

export function readRefreshToken(): string | undefined {
  const data = readPrivate(file);
  if (!data) return undefined;
  if (data.length <= 28) throw new Error('Invalid Drive vault');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(config.driveClientId));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}

export function disconnectDrive(): void {
  fs.rmSync(file, { force: true });
}
