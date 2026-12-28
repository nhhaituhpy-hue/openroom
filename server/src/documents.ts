// RP-34: private documents attached to one meeting. Only a small allowlist of
// types is accepted and the bytes must match the type, so an HTML or SVG page
// can never be uploaded as a "document". Downloads are always served as an
// attachment with nosniff, never rendered in the page.
export interface DocumentMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  uploadedAt: number;
}

export const DOC_MAX_BYTES = 5 * 1024 * 1024;
export const DOC_MAX_COUNT = 10;
export const DOC_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

export function docExtension(name: string): string | null {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name.trim());
  if (!m) return null;
  const ext = m[1].toLowerCase();
  return Object.hasOwn(DOC_TYPES, ext) ? ext : null;
}

// The display name is only ever a label: it is stripped of paths, control
// characters and separators, and is never used as a file path.
export function safeDocName(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? '';
  const clean = base.replace(/[\p{Cc}"<>|?*:]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return clean || 'document';
}

function utf8Text(data: Buffer): boolean {
  if (data.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(data); return true; } catch { return false; }
}

export function docMatchesType(ext: string, data: Buffer): boolean {
  if (!data.length) return false;
  if (ext === 'pdf') return data.subarray(0, 5).toString('latin1') === '%PDF-';
  if (ext === 'png') return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'jpg' || ext === 'jpeg') return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  return utf8Text(data);
}

export function checkUpload(name: string, data: Buffer): { ok: true; ext: string; type: string; name: string } | { ok: false; error: string } {
  const ext = docExtension(name);
  if (!ext) return { ok: false, error: 'type-not-allowed' };
  if (!data.length) return { ok: false, error: 'empty' };
  if (data.length > DOC_MAX_BYTES) return { ok: false, error: 'too-large' };
  if (!docMatchesType(ext, data)) return { ok: false, error: 'type-mismatch' };
  return { ok: true, ext, type: DOC_TYPES[ext], name: safeDocName(name) };
}
