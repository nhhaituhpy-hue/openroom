import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * Google Drive export via a service account (no per-user OAuth). The admin
 * pastes a service-account JSON key + a target folder ID in /admin; recordings
 * are uploaded there as video/webm files.
 *
 * Flow: sign a JWT (RS256) with the service account private key → exchange for
 * an access token at Google's OAuth endpoint → multipart upload to Drive.
 * No extra dependencies (node:crypto + fetch).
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
        authorization: `Bearer ${tokenData.access_token}`,
        'content-type': `multipart/related; boundary=${boundary}`,
      },
      body: body as unknown as BodyInit,
    });
    const upData = (await upRes.json()) as Record<string, unknown>;
    if (!upRes.ok) {
      return { ok: false, error: `drive-upload-failed: ${JSON.stringify(upData).slice(0, 200)}` };
    }
    return { ok: true, fileId: upData.id as string };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}