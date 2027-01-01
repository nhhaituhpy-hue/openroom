// RP-49: a self-hosted speech recognizer. The administrator may point
// transcription at a machine on the local network; the destination is checked
// on every request (scheme, credentials, resolved address) so a public host or
// a name that suddenly resolves outside cannot receive audio. When the local
// recognizer is configured and fails, the error is reported — the audio is
// never quietly sent to an outside service instead.
import { lookup as dnsLookup } from 'node:dns/promises';
import type { AISettings } from './aiSettings.js';

export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
export type Destination = { ok: true; url: URL } | { ok: false; reason: 'invalid' | 'scheme' | 'credentials' | 'not-local' | 'unresolved' };

const defaultResolve: Resolver = (host) => dnsLookup(host, { all: true, verbatim: true });

/** Loopback and private ranges only (RFC 1918 / RFC 4193). Anything else,
 *  including link-local and multicast, is not a local recognizer. */
export function isLocalAddress(address: string): boolean {
  const value = address.trim().toLowerCase();
  if (value.startsWith('::ffff:')) return isLocalAddress(value.slice(7));
  if (value.includes('.')) {
    const parts = value.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
    const [a, b] = parts;
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (value === '::1') return true;
  return /^f[cd][0-9a-f]{2}:/.test(value); // fc00::/7
}

/** Protocol, credentials and query checks shared by both entry points. */
function basicShape(raw: unknown): Destination {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 300) return { ok: false, reason: 'invalid' };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, reason: 'invalid' }; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, reason: 'scheme' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  if (url.search || url.hash) return { ok: false, reason: 'invalid' };
  return { ok: true, url };
}

/** Synchronous check used when the administrator saves the address: a literal
 *  local host or `localhost` only — a name is resolved at request time. */
export function localUrlShape(raw: unknown): Destination {
  const basic = basicShape(raw);
  if (!basic.ok) return basic;
  const host = basic.url.hostname.replace(/^\[|\]$/g, '');
  if (host !== 'localhost' && !isLocalAddress(host)) return { ok: false, reason: 'not-local' };
  return basic;
}

/** Full check before a request: shape plus the addresses the name resolves to.
 *  Every resolved address must be local; a name that resolves to anything else
 *  is refused even if one answer was local. */
export async function checkDestination(raw: string, resolve: Resolver = defaultResolve): Promise<Destination> {
  const basic = basicShape(raw);
  if (!basic.ok) return basic;
  const host = basic.url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || isLocalAddress(host)) return basic;
  let answers: { address: string; family: number }[];
  try { answers = await resolve(host); } catch { return { ok: false, reason: 'unresolved' }; }
  if (!answers.length) return { ok: false, reason: 'unresolved' };
  if (!answers.every((a) => isLocalAddress(a.address))) return { ok: false, reason: 'not-local' };
  return basic;
}

export interface LocalAsrDeps {
  request?: typeof fetch;
  resolve?: Resolver;
  timeoutMs?: number;
}

/** POST one audio file to the local recognizer's OpenAI-compatible endpoint.
 *  Throws 'local-asr' on any failure; callers must not fall back to a remote
 *  provider. */
export async function localTranscribeJson(settings: AISettings, form: FormData, signal: AbortSignal, deps: LocalAsrDeps = {}): Promise<any> {
  if (!settings.localAsrUrl) throw new Error('local-asr');
  const destination = await checkDestination(settings.localAsrUrl, deps.resolve ?? defaultResolve);
  if (!destination.ok) throw new Error('local-asr');
  const request = deps.request ?? fetch;
  const base = destination.url.href.endsWith('/') ? destination.url.href : `${destination.url.href}/`;
  const url = new URL('v1/audio/transcriptions', base);
  const deadline = AbortSignal.timeout(deps.timeoutMs ?? 180_000);
  let res: Response;
  try {
    res = await request(url.toString(), {
      method: 'POST', body: form, redirect: 'error',
      signal: AbortSignal.any([deadline, signal]),
    });
  } catch {
    throw new Error('local-asr');
  }
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error('local-asr'); }
  try { return await res.json(); } catch { throw new Error('local-asr'); }
}

/** The local recognizer as a caption provider: same shape as the OpenAI one,
 *  no key, no remote fallback. */
export function localCaptionProvider(settings: AISettings, deps: LocalAsrDeps = {}) {
  return {
    async transcribe(audio: Uint8Array, mime: string, signal: AbortSignal): Promise<string> {
      const form = new FormData();
      form.set('model', settings.transcriptionModel);
      form.set('language', settings.language);
      form.set('file', new Blob([Buffer.from(audio)], { type: mime || 'audio/webm' }), 'chunk.webm');
      const data = await localTranscribeJson(settings, form, signal, deps);
      return typeof data?.text === 'string' ? data.text : '';
    },
  };
}
