import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * Google Drive export. Two credential modes:
 *
 *   1. OAuth (recommended) — the admin pastes a Client ID + Secret once, the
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
  token_uri?: string;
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

async function multipartUpload(
  filePath: string,
  fileName: string,
  accessToken: string,
  folderId?: string,
): Promise<DriveUploadResult> {
  const metadata = { name: fileName, ...(folderId ? { parents: [folderId] } : {}) };
  const boundary = `openroom-${Date.now()}`;
  const fileBytes = fs.readFileSync(filePath);
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    ),
    Buffer.from(`--${boundary}\r\nContent-Type: video/webm\r\n\r\n`),
    fileBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const upRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      'content-type': `multipart/related; boundary=${boundary}`,
    },
    body: body as unknown as BodyInit,
  });
  const upData = (await upRes.json()) as Record<string, unknown>;
  if (!upRes.ok) return { ok: false, error: `drive-upload-failed: ${JSON.stringify(upData).slice(0, 200)}` };
  return { ok: true, fileId: upData.id as string };
}

// --- Service account --------------------------------------------------------

export async function uploadToDrive(
  filePath: string,
  fileName: string,
  folderId: string,
  serviceAccountJson: string,
): Promise<DriveUploadResult> {
  try {
    const sa = JSON.parse(serviceAccountJson) as ServiceAccount;
    if (!sa.client_email || !sa.private_key) return { ok: false, error: 'invalid-service-account' };
    const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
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
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });
    const tokenData = (await tokenRes.json()) as Record<string, unknown>;
    if (!tokenData.access_token) {
      return { ok: false, error: `drive-auth-failed: ${JSON.stringify(tokenData).slice(0, 200)}` };
    }
    return multipartUpload(filePath, fileName, tokenData.access_token as string, folderId);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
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
    if (!d.refresh_token) {
      return { ok: false, error: `oauth-token-failed: ${JSON.stringify(d).slice(0, 200)}` };
    }
    return { ok: true, refreshToken: d.refresh_token as string };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function uploadWithRefreshToken(
  filePath: string,
  fileName: string,
  refreshToken: string,
  clientId: string,
  clientSecret: string,
): Promise<DriveUploadResult> {
  try {
    const tr = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
      }),
    });
    const td = (await tr.json()) as Record<string, unknown>;
    if (!td.access_token) {
      return { ok: false, error: `oauth-token-failed: ${JSON.stringify(td).slice(0, 200)}` };
    }
    return multipartUpload(filePath, fileName, td.access_token as string);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}