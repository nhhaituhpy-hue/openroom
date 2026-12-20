import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';

const file = path.join(config.dataDir, 'drive.vault'); // Existing env-backed OAuth tokens.
const settings = path.join(config.dataDir, 'drive-settings.vault');
const localKey = path.join(config.dataDir, 'drive-settings.key');
const purpose = Buffer.from('openroom:drive-settings:v1');

export type DriveRoot = {id:string; name:string};
const legacyRoot = path.join(config.dataDir, 'drive-folder.vault');
const folderPurpose = Buffer.from('openroom:legacy-drive-folder:v1');

type SavedDrive = (
  | { mode: 'off' }
  | { mode: 'service-account'; serviceAccount: string; folderId: string }
  | { mode: 'oauth'; clientId: string; clientSecret: string; refresh?: string; root?: DriveRoot }) & { destination?: string };

function envKey(): Buffer {
  if (!/^[a-f0-9]{64}$/i.test(config.driveVaultKey)) throw new Error('Invalid Drive key');
  return Buffer.from(config.driveVaultKey, 'hex');
}

function settingsKey(create = false): Buffer {
  if (config.driveVaultKey) return envKey();
  const key = readPrivate(localKey);
  if (key?.length === 32) return key;
  if (key || !create) throw new Error('Drive settings locked');
  const fresh = crypto.randomBytes(32);
  writePrivate(localKey, fresh);
  return fresh;
}

// Same authenticated envelope as the legacy token; distinct purpose for portal settings.
function seal(plain: string, key: Buffer, aad: Buffer): Buffer {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
}

function open(data: Buffer, key: Buffer, aad: Buffer): string {
  if (data.length <= 28) throw new Error('Invalid Drive vault');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAAD(aad);
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}

function saved(): SavedDrive | undefined {
  const data = readPrivate(settings);
  if (!data) return;
  const value = JSON.parse(open(data, settingsKey(), purpose));
  if (value?.mode === 'service-account' && value.folderId && value.serviceAccount) return value;
  if (value?.mode === 'off' || (value?.mode === 'oauth' && value.clientId && value.clientSecret)) return value;
  throw new Error('Invalid Drive settings');
}

// A single atomic write binds the portal's refresh token to the selected OAuth client.
// Older portal vaults have no generation. Use an opaque, key-scoped binding
// until the next explicit edit. Never return these identifiers to the client.
function legacyPortalId(refresh: string) {
  return crypto.createHmac('sha256',settingsKey()).update(refresh).digest('hex');
}

function save(value: SavedDrive): void {
  value.destination ??= crypto.randomUUID();
  writePrivate(settings, seal(JSON.stringify(value), settingsKey(!readPrivate(settings)), purpose));
}

// Only a readable legacy file with unusable authorization can be discarded.
// A failed portal read (including a missing key) must always stay locked.
export class LegacyDriveLocked extends Error {}

export function effectiveDrive() {
  const value = saved();
  if (value) return {
    destination: value.destination ?? (value.mode === 'oauth' && value.refresh ? legacyPortalId(value.refresh) : undefined),
    source: 'portal', mode: value.mode, clientId: value.mode === 'oauth' ? value.clientId : '',
    clientSecret: value.mode === 'oauth' ? value.clientSecret : '',
    refresh: value.mode === 'oauth' ? value.refresh : undefined,
    root: value.mode === 'oauth' && value.refresh ? value.root : undefined,
    serviceAccount: value.mode === 'service-account' ? value.serviceAccount : '',
    folderId: value.mode === 'service-account' ? value.folderId : '',
  };
  const { driveClientId: clientId, driveClientSecret: clientSecret, driveServiceAccount: serviceAccount } = config;
  const ready = !!clientId && !!clientSecret && /^[a-f0-9]{64}$/i.test(config.driveVaultKey);
  const token = readPrivate(file);
  let refresh: string | undefined;
  if (token) {
    if (!ready) throw new LegacyDriveLocked();
    try { refresh = open(token, envKey(), Buffer.from(clientId)); }
    catch { throw new LegacyDriveLocked(); }
    if (!refresh) throw new LegacyDriveLocked();
  }
  const raw = refresh && readPrivate(legacyRoot);
  const savedRoot = raw ? JSON.parse(open(raw, envKey(), folderPurpose)) : undefined;
  const root: DriveRoot | undefined = savedRoot && { id:savedRoot.id, name:savedRoot.name };
  const destination = refresh && crypto.createHash('sha256').update(token!).update(
    savedRoot?.destination ?? root?.id ?? '').digest('hex');
  return { root, destination, source: 'environment', mode: ready ? 'oauth' : 'off', clientId, clientSecret, serviceAccount,
    folderId: '', refresh };
}

// Keep environment credentials in the environment; do not copy the client
// secret/token to portal settings just to remember a destination.
export function saveDriveRoot(root: DriveRoot, automatic = false): void {
  const current = effectiveDrive();
  if (!current.refresh) throw new Error('Drive not connected');
  if (current.source === 'portal') {
    const { clientId, clientSecret, refresh } = current;
    save({mode:'oauth', clientId, clientSecret, refresh, root, destination:automatic ? current.destination : undefined});
  } else {
    const destination = automatic ? '' : crypto.randomUUID();
    writePrivate(legacyRoot, seal(JSON.stringify({...root,destination}), envKey(), folderPurpose));
  }
}

export function readRefreshToken(): string | undefined { return effectiveDrive().refresh; }

export function saveRefreshToken(refresh: string): void {
  const current = effectiveDrive();
  if (current.mode !== 'oauth' || !refresh) throw new Error('Drive not configured');
  const { clientId, clientSecret } = current;
  if (current.source === 'portal') save({ mode: 'oauth', clientId, clientSecret, refresh });
  else {
    if (current.refresh) throw new Error('Disconnect before changing accounts');
    fs.rmSync(legacyRoot, {force:true});
    writePrivate(file, seal(refresh, envKey(), Buffer.from(clientId)));
  }
}

export function disconnectDrive(): void {
  const value = saved();
  if (!value) {
    fs.rmSync(file, { force: true });
    // A removed token can no longer use a leftover folder. The next
    // connection also clears the sidecar before accepting a new token.
    try { fs.rmSync(legacyRoot, {force:true}); } catch { /* No active authorization. */ }
  }
  else if (value.mode === 'oauth') save({ mode: 'oauth', clientId: value.clientId, clientSecret: value.clientSecret });
}

// Only the signing identity is needed. Never take provider URLs from a pasted JSON file.
function serviceCredentials(text: unknown): string | undefined {
  if (typeof text !== 'string' || text.length > 16384) return;
  try {
    const { type, client_email, private_key } = JSON.parse(text);
    if (type !== 'service_account' || typeof client_email !== 'string' ||
        !/^[a-z0-9._-]+@[a-z0-9.-]+\.gserviceaccount\.com$/i.test(client_email) ||
        typeof private_key !== 'string' || !private_key.startsWith('-----BEGIN PRIVATE KEY-----') ||
        crypto.createPrivateKey(private_key).asymmetricKeyType !== 'rsa') return;
    return JSON.stringify({ type, client_email, private_key });
  } catch { return; }
}

export function applyDriveSettings(input: unknown, saveLegacyFolder: (id: string) => void): string | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'invalid-drive';
  const b = input as Record<string, unknown>;
  const only = (...keys: string[]) => Object.keys(b).every(k => k === 'mode' || keys.includes(k));
  const old = effectiveDrive();
  if (old.refresh) return 'disconnect-first';
  if (b.mode === 'oauth' && only('clientId', 'clientSecret')) {
    if (typeof b.clientId !== 'string' || b.clientId.length > 255 || !/^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(b.clientId)) return 'invalid-client-id';
    if (typeof b.clientSecret !== 'string' || !/^[A-Za-z0-9_-]{8,512}$/.test(b.clientSecret)) return 'invalid-client-secret';
    save({ mode:'oauth', clientId:b.clientId, clientSecret:b.clientSecret });
  } else if (b.mode === 'service-account' && only('serviceAccount', 'folderId')) {
    if (typeof b.folderId !== 'string' || !/^[a-zA-Z0-9_-]{1,256}$/.test(b.folderId)) return 'invalid-folder-id';
    const serviceAccount = b.serviceAccount === undefined ? old.serviceAccount : serviceCredentials(b.serviceAccount);
    if (!serviceAccount) return 'invalid-service-account';
    // For environment-managed accounts a folder-only change must not copy,
    // pin or shadow a credential that the operator can rotate externally.
    if (b.serviceAccount === undefined && old.source === 'environment') saveLegacyFolder(b.folderId);
    else save({ mode: 'service-account', folderId: b.folderId, serviceAccount });
  } else if (b.mode === 'off' && only()) save({ mode:'off' });
  else return 'invalid-drive';
}
