// RP-55: restore configuration from a backup package (RP-54). A preview lists
// every change before anything is written; an invalid package changes nothing;
// the configuration in force before a restore is kept so one step can undo it.
// Sections that hold credentials (AI key, protection secret, mail, Drive) are
// never restored here — they are reported as skipped and configured by hand.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { store, validPolicy } from './store.js';
import { readPolicy, savePolicy } from './usageStats.js';
import { exportConfigBackup } from './configBackup.js';
import { validName } from './directoryState.js';

const RESTORABLE = ['admin.allowedDomains', 'admin.retentionDays', 'stats.policy', 'storage.policy', 'directory.departments', 'templates'];
const MANUAL = ['ai', 'protection', 'mail'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

export interface Change { key: string; before: unknown; after: unknown; note: string }
export interface Skipped { key: string; reason: 'manual' | 'drive-required' | 'name-exists' }
export type Preview =
  | { ok: true; exportedAt: string; changes: Change[]; unchanged: string[]; skipped: Skipped[] }
  | { ok: false; error: 'invalid' | 'unsupported' };
export type ApplyResult =
  | { ok: true; applied: boolean; changes: Change[]; rollback: boolean }
  | { ok: false; error: 'invalid' | 'unsupported' | 'storage' | 'apply-failed' };

const rollbackFile = () => path.join(config.dataDir, 'config-restore-rollback.json');
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

interface Package { exportedAt: string; included: Record<string, unknown> }

/** Strict shape check. Anything not understood makes the whole package invalid. */
function parse(input: unknown): Package | 'unsupported' | null {
  if (!isObject(input) || input.format !== 'openroom-config' || input.version !== 1 || !isObject(input.included) ||
      typeof input.exportedAt !== 'string') return null;
  const included = input.included;
  for (const key of Object.keys(included)) {
    if (!RESTORABLE.includes(key) && !MANUAL.includes(key)) return 'unsupported';
  }
  if ('admin.allowedDomains' in included) {
    const value = included['admin.allowedDomains'];
    if (!Array.isArray(value) || value.length > 50 || !value.every((d) => typeof d === 'string' && d.length <= 253 && DOMAIN_RE.test(d))) return null;
  }
  // 0 means the administrator chose to keep history forever, so it is a valid value.
  if ('admin.retentionDays' in included && !int(included['admin.retentionDays'], 0, 3650)) return null;
  if ('stats.policy' in included) {
    const value = included['stats.policy'];
    if (!isObject(value) || Object.keys(value).some((k) => k !== 'enabled' && k !== 'retentionDays') ||
        typeof value.enabled !== 'boolean' || !int(value.retentionDays, 1, 365)) return null;
  }
  if ('storage.policy' in included && included['storage.policy'] !== null && !validPolicy(included['storage.policy'] as never)) return null;
  if ('directory.departments' in included) {
    const value = included['directory.departments'];
    if (!Array.isArray(value) || value.length > 200) return null;
    const ids = new Set<string>();
    for (const d of value) {
      if (!isObject(d) || Object.keys(d).some((k) => !['id', 'name', 'disabled'].includes(k)) || typeof d.id !== 'string' || !UUID_RE.test(d.id) ||
          typeof d.name !== 'string' || !validName(d.name) || typeof d.disabled !== 'boolean' || ids.has(d.id)) return null;
      ids.add(d.id);
    }
  }
  if ('templates' in included) {
    const value = included['templates'];
    if (!isObject(value) || Object.keys(value).length > 100 || !Object.values(value).every((t) => isObject(t) && typeof t.id === 'string')) return null;
  }
  for (const key of MANUAL) {
    if (key in included && included[key] !== null && !isObject(included[key])) return null;
  }
  return { exportedAt: input.exportedAt, included };
}

function departmentAdditions(included: Record<string, unknown>, skipped: Skipped[]) {
  const wanted = (included['directory.departments'] as { id: string; name: string; disabled: boolean }[] | undefined) ?? [];
  const current = store.data.directory?.departments ?? [];
  const ids = new Set(current.map((d) => d.id));
  const names = new Set(current.map((d) => d.name.normalize().toLowerCase()));
  const additions: { id: string; name: string; disabled: boolean }[] = [];
  for (const d of wanted) {
    if (ids.has(d.id)) continue;
    if (names.has(d.name.normalize().toLowerCase())) { skipped.push({ key: `directory.departments:${d.name}`, reason: 'name-exists' }); continue; }
    additions.push({ id: d.id, name: d.name, disabled: d.disabled });
    names.add(d.name.normalize().toLowerCase());
  }
  return additions;
}

export function previewRestore(input: unknown): Preview {
  const parsed = parse(input);
  if (parsed === 'unsupported') return { ok: false, error: 'unsupported' };
  if (!parsed) return { ok: false, error: 'invalid' };
  const included = parsed.included;
  const changes: Change[] = [];
  const unchanged: string[] = [];
  const skipped: Skipped[] = [];
  const compare = (key: string, before: unknown, after: unknown, note: string) => {
    if (JSON.stringify(before) === JSON.stringify(after)) unchanged.push(key);
    else changes.push({ key, before, after, note });
  };

  if ('admin.allowedDomains' in included) {
    compare('admin.allowedDomains', [...store.data.admin.allowedDomains].sort(), [...(included['admin.allowedDomains'] as string[])].sort(),
      'Domains allowed for host sign-in.');
  }
  if ('admin.retentionDays' in included) {
    compare('admin.retentionDays', store.data.retentionDays, included['admin.retentionDays'], 'Retention window for downloads and recordings.');
  }
  if ('stats.policy' in included) {
    const current = readPolicy();
    compare('stats.policy', { enabled: current.enabled, retentionDays: current.retentionDays }, included['stats.policy'], 'Usage statistics policy.');
  }
  if ('storage.policy' in included && included['storage.policy'] !== null) {
    const policy = included['storage.policy'] as { mode: string; days: number };
    const before = store.data.storage?.policy ?? null;
    if (policy.mode !== 'server') skipped.push({ key: 'storage.policy', reason: 'drive-required' });
    else compare('storage.policy', before, policy, 'Where recordings are kept and for how long.');
  }
  if ('directory.departments' in included) {
    const additions = departmentAdditions(included, skipped);
    if (additions.length) changes.push({ key: 'directory.departments', before: [], after: additions, note: 'Departments added; existing departments and members are kept.' });
    else unchanged.push('directory.departments');
  }
  if ('templates' in included) {
    compare('templates', store.data.templates ?? {}, included['templates'], 'Saved room templates (replaced by the package).');
  }
  for (const key of MANUAL) {
    if (key in included && included[key] !== null) skipped.push({ key, reason: 'manual' });
  }
  return { ok: true, exportedAt: parsed.exportedAt, changes, unchanged, skipped };
}

function applyIncluded(included: Record<string, unknown>): void {
  if (Array.isArray(included['admin.allowedDomains'])) {
    store.commitAdmin({ ...store.data.admin, allowedDomains: [...(included['admin.allowedDomains'] as string[])] });
  }
  if (typeof included['admin.retentionDays'] === 'number') store.retain(included['admin.retentionDays']);
  if (isObject(included['stats.policy'])) {
    const value = included['stats.policy'] as { enabled: boolean; retentionDays: number };
    const current = readPolicy();
    if (current.enabled !== value.enabled || current.retentionDays !== value.retentionDays) {
      savePolicy({ enabled: value.enabled, retentionDays: value.retentionDays, revision: current.revision });
    }
  }
  if (isObject(included['storage.policy'])) {
    const policy = included['storage.policy'] as { mode: string; days: number };
    if (policy.mode === 'server') {
      const previous = store.data.storage;
      store.data.storage = { policy: { mode: 'server', days: policy.days as 1 | 3 | 7 | 15 | 30 }, revision: randomUUID() };
      try { store.save(); } catch { store.data.storage = previous; throw new Error('storage'); }
    }
  }
  if (Array.isArray(included['directory.departments'])) {
    const additions = departmentAdditions(included, []);
    if (additions.length) {
      const current = store.data.directory;
      const base = current ?? { revision: 0, managed: true, departments: [], accounts: [], audit: [] };
      const previous = store.data.directory;
      store.data.directory = { ...base, revision: base.revision + 1, departments: [...base.departments, ...additions] };
      try { store.save(); } catch { store.data.directory = previous; throw new Error('storage'); }
    }
  }
  if (isObject(included['templates'])) {
    const previous = store.data.templates;
    store.data.templates = { ...(included['templates'] as Record<string, never>) };
    try { store.save(); } catch { store.data.templates = previous; throw new Error('storage'); }
  }
}

export function applyRestore(input: unknown, now = Date.now()): ApplyResult {
  const preview = previewRestore(input);
  if (!preview.ok) return preview;
  if (!preview.changes.length) return { ok: true, applied: false, changes: [], rollback: false };
  const parsed = parse(input) as Package;
  // The configuration in force is kept before anything is written.
  const snapshot = exportConfigBackup(now);
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(rollbackFile(), JSON.stringify(snapshot), { mode: 0o600 });
  } catch { return { ok: false, error: 'storage' }; }
  try {
    applyIncluded(parsed.included);
    return { ok: true, applied: true, changes: preview.changes, rollback: true };
  } catch {
    try {
      const back = parse(snapshot);
      if (back && back !== 'unsupported') applyIncluded(back.included);
    } catch { /* best effort: the snapshot file stays for a manual restore */ }
    return { ok: false, error: 'apply-failed' };
  }
}

export function undoAvailable(): { available: boolean; at: string | null } {
  try {
    const raw = JSON.parse(fs.readFileSync(rollbackFile(), 'utf8')) as { exportedAt?: unknown };
    return { available: true, at: typeof raw.exportedAt === 'string' ? raw.exportedAt : null };
  } catch { return { available: false, at: null }; }
}

/** Put back the configuration kept before the last restore. */
export function undoRestore(): { ok: true; changes: Change[] } | { ok: false; error: 'none' | 'invalid' | 'apply-failed' } {
  let raw: unknown;
  try { raw = JSON.parse(fs.readFileSync(rollbackFile(), 'utf8')); } catch { return { ok: false, error: 'none' }; }
  const preview = previewRestore(raw);
  if (!preview.ok) return { ok: false, error: 'invalid' };
  const parsed = parse(raw) as Package;
  try {
    applyIncluded(parsed.included);
    fs.rmSync(rollbackFile(), { force: true });
    return { ok: true, changes: preview.changes };
  } catch { return { ok: false, error: 'apply-failed' }; }
}
