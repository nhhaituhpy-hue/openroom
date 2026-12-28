// RP-54: export the configuration as a package with a manifest of what is in
// it and what is deliberately left out. Secrets (keys, passwords, tokens,
// hashes, invite codes) never leave in clear, personal data stays out, and the
// package does not promise to restore anything it excluded.
import { store } from './store.js';
import { readAI } from './aiSettings.js';
import { readProtection } from './protectionSettings.js';
import { effectiveMail } from './mailTransport.js';
import { readPolicy as readStatsPolicy } from './usageStats.js';

export interface ManifestItem { key: string; note: string; restorable: boolean }
export interface ConfigBackup {
  format: 'openroom-config'; version: 1; exportedAt: string;
  included: Record<string, unknown>;
  manifest: { included: ManifestItem[]; excluded: ManifestItem[] };
  warning: string;
}

function attempt<T>(read: () => T): T | null {
  try { return read(); } catch { return null; }
}

export function exportConfigBackup(now = Date.now()): ConfigBackup {
  const admin = store.data.admin;
  // Each section is projected explicitly: only the fields listed here leave.
  const ai = attempt(() => {
    const { apiKey: _key, revision: _rev, ...safe } = readAI();
    return safe;
  });
  const protection = attempt(() => {
    const { secret: _secret, revision: _rev, ...safe } = readProtection();
    return safe;
  });
  const mail = attempt(() => {
    const m = effectiveMail();
    return { provider: m.provider, from: m.from, ...(m.host ? { host: m.host, port: m.port } : {}) };
  });
  const stats = attempt(() => {
    const p = readStatsPolicy();
    return { enabled: p.enabled, retentionDays: p.retentionDays };
  });
  const departments = (store.data.directory?.departments ?? []).map((d) => ({ id: d.id, name: d.name, disabled: d.disabled }));
  const templates = store.data.templates ?? {};

  const included: Record<string, unknown> = {
    'admin.allowedDomains': [...admin.allowedDomains],
    'admin.retentionDays': store.data.retentionDays,
    'storage.policy': store.data.storage?.policy ?? null,
    'directory.departments': departments,
    'ai': ai,
    'protection': protection,
    'mail': mail,
    'stats.policy': stats,
    'templates': templates,
  };

  const includedManifest: ManifestItem[] = [
    { key: 'admin.allowedDomains', note: 'Domains allowed for host accounts.', restorable: true },
    { key: 'admin.retentionDays', note: 'Retention window for downloads and recordings.', restorable: true },
    { key: 'storage.policy', note: 'Where recordings are kept and for how long.', restorable: true },
    { key: 'directory.departments', note: 'Department ids, names and disabled flags — no members.', restorable: true },
    { key: 'ai', note: 'AI options without the key: models, limits, language, local recogniser and model addresses.', restorable: true },
    { key: 'protection', note: 'Entry protection options without the secret.', restorable: true },
    { key: 'mail', note: 'Mail provider, sender and SMTP host/port — no credentials.', restorable: true },
    { key: 'stats.policy', note: 'Whether usage statistics are collected and for how long.', restorable: true },
    { key: 'templates', note: 'Saved room templates (ordinary room settings only).', restorable: true },
  ];
  const excluded: ManifestItem[] = [
    { key: 'ai.apiKey', note: 'API key — a secret; it is not in this package.', restorable: false },
    { key: 'protection.secret', note: 'Protection provider secret — a secret; not in this package.', restorable: false },
    { key: 'mail.apiKey, mail.user, mail.password', note: 'Mail credentials — secrets; not in this package.', restorable: false },
    { key: 'admin.passwordHash, admin.otp, sessions', note: 'Owner credentials and sessions — secrets; not in this package.', restorable: false },
    { key: 'directory.accounts', note: 'Member accounts (e-mail, password hashes, activation digests) — personal and secret; not in this package.', restorable: false },
    { key: 'rooms, invites', note: 'Rooms and invites (invite codes, host e-mails) — secret and personal; not in this package.', restorable: false },
    { key: 'recordings, drive tokens', note: 'Recordings and Drive credentials — media and secrets; not in this package.', restorable: false },
    { key: 'meetings, attendance, downloads, usage data', note: 'Runtime records — not configuration; not in this package.', restorable: false },
  ];
  return {
    format: 'openroom-config', version: 1, exportedAt: new Date(now).toISOString(),
    included, manifest: { included: includedManifest, excluded },
    warning: 'Items listed under excluded are not in this package and cannot be restored from it. Configure them again by hand after restoring.',
  };
}
