// RP-33: links the host pins in a room. Only http(s) addresses are accepted,
// credentials in the address are refused, and the server never requests the
// address itself — no preview, no favicon, no fetch of any kind.
export interface PinnedLink {
  id: string;
  title: string;
  url: string;
}

export const LINKS_MAX = 10;

export function normalizeLink(input: unknown): { title: string; url: string } | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!url || url.length > 500 || title.length > 120) return null;
  if (/[\p{Cc}\s]/u.test(url)) return null;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  return { title: title || parsed.hostname, url: parsed.toString() };
}

export function normalizeLinks(input: unknown): PinnedLink[] | null {
  if (!Array.isArray(input) || input.length > LINKS_MAX) return null;
  const out: PinnedLink[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const link = normalizeLink(raw);
    if (!link || seen.has(link.url)) return null;
    seen.add(link.url);
    const id = typeof (raw as Record<string, unknown>)?.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(String((raw as Record<string, unknown>).id))
      ? String((raw as Record<string, unknown>).id) : `l${out.length + 1}`;
    out.push({ id, ...link });
  }
  return out;
}
