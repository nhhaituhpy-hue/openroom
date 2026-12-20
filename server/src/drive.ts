import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * Google Drive export. Two credential modes:
 *
 *   1. OAuth (recommended) — the admin saves client credentials, the
 *      user clicks "Connect Google Drive", approves via Google's consent
 *      screen, and recordings land in *their own* Drive. Easiest for
 *      non-technical users — no service account, no folder sharing.
 *
 *   2. Service account (advanced) — server-to-server; recordings go to a
 *      shared folder. Keep for automation/headless setups.
 *
 * No extra dependencies (node:crypto for the JWT + fetch for the REST calls).
 */

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signJwt(claims: Record<string, unknown>, privateKeyPem: string): string {
  const header = { alg: 'RS256', typ: 'JWT' };
  const enc = (o: unknown) => base64url(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc(header)}.${enc(claims)}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKeyPem);
  return `${unsigned}.${base64url(sig)}`;
}

export interface DriveUploadResult {
  ok: boolean;
  fileId?: string;
  error?: string;
}

export async function multipartUpload(
  filePath: string,
  fileName: string,
  accessToken: string,
  folderId?: string,
  id?: string,
): Promise<DriveUploadResult> {
  const metadata = { id, name: fileName, ...(folderId ? { parents: [folderId] } : {}) };
  const boundary = `openroom-${crypto.randomUUID()}`;
  const fileBytes = fs.readFileSync(filePath);
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(`--${boundary}\r\nContent-Type: video/webm\r\n\r\n`),
    fileBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true', {
    method: 'POST', redirect: 'error',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': `multipart/related; boundary=${boundary}`,
    },
    body: body as unknown as BodyInit,
  });
  const upData = (await upRes.json()) as Record<string, unknown>;
  if (!upRes.ok || typeof upData.id !== 'string' || !upData.id) return { ok: false, error: 'drive-upload-failed' };
  return { ok: true, fileId: upData.id };
}

// --- Service account --------------------------------------------------------

export async function serviceAccess(serviceAccountJson: string): Promise<string> {
  const sa = JSON.parse(serviceAccountJson) as ServiceAccount;
  if (!sa.client_email || !sa.private_key) throw new Error('invalid-service-account');
  const tokenUri = 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const jwt = signJwt(
    {
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive.file',
      aud: tokenUri,
      iat: now,
      exp: now + 3600,
    },
    sa.private_key,
  );
  const tokenRes = await fetch(tokenUri, {
    method: 'POST', redirect:'error', signal:AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const tokenData = (await tokenRes.json()) as Record<string, unknown>;
  if (!tokenRes.ok || typeof tokenData.access_token !== 'string' || !tokenData.access_token) {
    throw new Error('drive-auth-failed');
  }
  return tokenData.access_token;
}

export async function uploadToDrive(
  filePath: string,
  fileName: string,
  folderId: string,
  serviceAccountJson: string,
): Promise<DriveUploadResult> {
  try {
    return await multipartUpload(filePath, fileName, await serviceAccess(serviceAccountJson), folderId);
  } catch {
    return { ok: false, error: 'drive-request-failed' };
  }
}

// --- OAuth (user's own Drive) ------------------------------------------------

export function buildOAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/drive.file',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function exchangeCodeForToken(
  code: string,
  clientId: string,
  clientSecret: string,
  redirectUri: string,
): Promise<{ ok: boolean; refreshToken?: string; error?: string }> {
  try {
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });
    const d = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok || typeof d.refresh_token !== 'string' || !d.refresh_token) {
      return { ok: false, error: 'oauth-token-failed' };
    }
    return { ok: true, refreshToken: d.refresh_token };
  } catch {
    return { ok: false, error: 'drive-request-failed' };
  }
}

export async function oauthAccess(refreshToken: string, clientId: string, clientSecret: string): Promise<string> {
  const tr = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect:'error', signal:AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    }),
  });
  const td = (await tr.json()) as Record<string, unknown>;
  if (!tr.ok || typeof td.access_token !== 'string' || !td.access_token) throw new Error('drive-token-failed');
  return td.access_token;
}

export async function uploadWithRefreshToken(
  filePath: string,
  fileName: string,
  refreshToken: string,
  clientId: string,
  clientSecret: string,
): Promise<DriveUploadResult> {
  try {
    const token = await oauthAccess(refreshToken, clientId, clientSecret);
    return await multipartUpload(filePath, fileName, token);
  } catch { return { ok: false, error: 'drive-request-failed' }; }
}

const files = 'https://www.googleapis.com/drive/v3/files';
export const driveIdValid = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);

async function readDrive(token: string, path: string) {
  return fetch(`${files}/${path}`, { headers:{authorization:`Bearer ${token}`},
    redirect:'error', signal:AbortSignal.timeout(15000) });
}

export async function allocateDriveId(token: string): Promise<string> {
  const r = await readDrive(token, 'generateIds?count=1&space=drive&type=files');
  if (!r.ok) throw new Error('drive-id-failed');
  const {ids} = await r.json() as {ids?: unknown[]};
  if (!Array.isArray(ids) || ids.length !== 1 || !driveIdValid(ids[0])) throw new Error('drive-id-failed');
  return ids[0];
}

export async function driveMetadata(token: string, id: string) {
  if (!driveIdValid(id)) throw new Error('invalid-drive-id');
  const fields = 'id,size,sha256Checksum,parents,trashed,capabilities(canDownload)';
  const r = await readDrive(token, `${id}?supportsAllDrives=true&fields=${fields}`);
  if (r.status === 404) return undefined;
  if (!r.ok) throw new Error('drive-read-failed');
  return await r.json() as {id:string; size:string; sha256Checksum:string; parents:string[];
    trashed:boolean; capabilities?:{canDownload:boolean}};
}
