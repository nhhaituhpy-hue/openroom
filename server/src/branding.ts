// RP-56a: the organisation's own name and logo for every page. Name is plain
// text (escaped by the client, never HTML); logo is a small raster image whose
// bytes are checked against its declared type. Nothing here is secret, and
// "reset" puts back the default name and removes the logo.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { config } from './config.js';
import { deriveAccent, type AccentPalette } from './brandingColor.js';

export const DEFAULT_BRAND_NAME = 'OpenRoom';
export const MAX_BRAND_NAME = 60;
export const MAX_LOGO_BYTES = 256 * 1024;

export type LogoMime = 'image/png' | 'image/jpeg' | 'image/webp';
export interface Branding {
  name: string;
  logo: { mime: LogoMime; bytes: number; version: string } | null;
  accent: AccentPalette | null;
  revision: string;
}
interface Stored { name?: string; logo?: { mime: LogoMime; bytes: number; version: string; file: string }; accent?: string; revision?: string }

const dir = () => path.join(config.dataDir, 'branding');
const metaFile = () => path.join(dir(), 'branding.json');

function readStored(): Stored {
  try {
    const raw = JSON.parse(fs.readFileSync(metaFile(), 'utf8')) as Stored;
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}
function writeStored(value: Stored): void {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = `${metaFile()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, metaFile());
}

export function validBrandName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const name = value.trim();
  if (!name || Array.from(name).length > MAX_BRAND_NAME || name !== value) return false;
  return !/[\x00-\x1f\x7f<>]/.test(name);
}

export function readBranding(): Branding {
  const stored = readStored();
  const name = typeof stored.name === 'string' && validBrandName(stored.name) ? stored.name : DEFAULT_BRAND_NAME;
  const logo = stored.logo && fs.existsSync(path.join(dir(), stored.logo.file)) ? { mime: stored.logo.mime, bytes: stored.logo.bytes, version: stored.logo.version } : null;
  const accent = typeof stored.accent === 'string' ? deriveAccent(stored.accent) : null;
  return { name, logo, accent, revision: typeof stored.revision === 'string' ? stored.revision : 'initial' };
}

/** The type is taken from the bytes, not from the request. */
export function imageType(bytes: Buffer): LogoMime | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

function bump(stored: Stored): Branding {
  writeStored({ ...stored, revision: randomUUID() });
  return readBranding();
}

export function saveBrandName(input: unknown): Branding {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid');
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).every((k) => k === 'name' || k === 'revision')) throw new Error('invalid');
  if (!validBrandName(body.name) || typeof body.revision !== 'string') throw new Error('invalid');
  const stored = readStored();
  if (body.revision !== readBranding().revision) throw new Error('stale');
  const name = body.name.trim();
  return bump(name === DEFAULT_BRAND_NAME ? { ...stored, name: undefined } : { ...stored, name });
}

/** RP-56b: one chosen colour, or null to go back to the default accent. A
 *  colour that cannot meet the contrast rules is refused, not adjusted. */
export function saveBrandAccent(input: unknown): Branding {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid');
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).every((k) => k === 'accent' || k === 'revision') || typeof body.revision !== 'string') throw new Error('invalid');
  const stored = readStored();
  if (body.revision !== readBranding().revision) throw new Error('stale');
  if (body.accent === null || body.accent === '') {
    const { accent: _accent, ...rest } = stored;
    return bump(rest);
  }
  if (typeof body.accent !== 'string') throw new Error('invalid');
  const palette = deriveAccent(body.accent.trim());
  if (!palette) throw new Error('contrast');
  return bump({ ...stored, accent: palette.base });
}

export function saveBrandLogo(input: Buffer, revision: unknown): Branding {
  if (typeof revision !== 'string') throw new Error('invalid');
  if (input.length > MAX_LOGO_BYTES) throw new Error('too-big');
  const mime = imageType(input);
  if (!mime) throw new Error('invalid-image');
  const stored = readStored();
  if (revision !== readBranding().revision) throw new Error('stale');
  const version = createHash('sha256').update(input).digest('hex').slice(0, 12);
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : 'webp';
  const file = `logo-${version}.${ext}`;
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), file), input, { mode: 0o600 });
  const next = bump({ ...stored, logo: { mime, bytes: input.length, version, file } });
  if (stored.logo && stored.logo.file !== file) fs.rmSync(path.join(dir(), stored.logo.file), { force: true });
  return next;
}

export function removeBrandLogo(): Branding {
  const stored = readStored();
  if (stored.logo) fs.rmSync(path.join(dir(), stored.logo.file), { force: true });
  const { logo: _logo, ...rest } = stored;
  return bump(rest);
}

/** Put the default name back and remove the logo. */
export function resetBranding(): Branding {
  const stored = readStored();
  if (stored.logo) fs.rmSync(path.join(dir(), stored.logo.file), { force: true });
  return bump({});
}

export function readLogo(): { bytes: Buffer; mime: LogoMime; version: string } | null {
  const stored = readStored();
  if (!stored.logo) return null;
  try {
    return { bytes: fs.readFileSync(path.join(dir(), stored.logo.file)), mime: stored.logo.mime, version: stored.logo.version };
  } catch { return null; }
}
