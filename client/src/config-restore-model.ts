// RP-55: the admin restore view's pure part — no DOM, no network.
export interface RestoreChange { key: string; before: unknown; after: unknown; note: string }
export interface RestoreSkipped { key: string; reason: string }
export type RestorePreview =
  | { ok: true; exportedAt: string; changes: RestoreChange[]; unchanged: string[]; skipped: RestoreSkipped[] }
  | { ok: false; error: 'invalid' | 'unsupported' };

export function readPreview(data: unknown): RestorePreview {
  if (!data || typeof data !== 'object') return { ok: false, error: 'invalid' };
  const p = data as Record<string, any>;
  if (p.ok !== true) return { ok: false, error: p.error === 'unsupported' ? 'unsupported' : 'invalid' };
  if (typeof p.exportedAt !== 'string' || !Array.isArray(p.changes)) return { ok: false, error: 'invalid' };
  const changes: RestoreChange[] = [];
  for (const c of p.changes) {
    if (!c || typeof c.key !== 'string' || typeof c.note !== 'string') return { ok: false, error: 'invalid' };
    changes.push({ key: c.key, before: c.before, after: c.after, note: c.note });
  }
  const skipped: RestoreSkipped[] = Array.isArray(p.skipped)
    ? p.skipped.filter((s: any) => s && typeof s.key === 'string').map((s: any) => ({ key: s.key, reason: String(s.reason ?? '') })) : [];
  return {
    ok: true, exportedAt: p.exportedAt, changes, skipped,
    unchanged: Array.isArray(p.unchanged) ? p.unchanged.filter((k: unknown) => typeof k === 'string') : [],
  };
}

/** A short, readable form of a before/after value. */
export function describeValue(value: unknown, max = 140): string {
  if (value === undefined) return '—';
  if (value === null) return 'null';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
