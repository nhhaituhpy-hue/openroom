import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';

const file = path.join(config.dataDir, 'mail.vault');
const purpose = Buffer.from('openroom:resend:v1');

// Even an unreadable/corrupt vault must close setup. Never replace a credential.
export function hasMailVault(): boolean {
  try { return !!fs.lstatSync(file, { throwIfNoEntry: false }); }
  catch { return true; }
}

export function saveMailKey(value: string): void {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(config.mailVaultKey, 'hex'), nonce);
  cipher.setAAD(purpose);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  // Publish a complete private file with exclusive create semantics across processes.
  const temp = `${file}.${randomUUID()}.pending`;
  writePrivate(temp, Buffer.concat([nonce, cipher.getAuthTag(), encrypted]));
  try { fs.linkSync(temp, file); }
  finally { fs.unlinkSync(temp); }
}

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
