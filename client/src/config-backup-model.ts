// RP-54: the admin backup view's pure part — no DOM, no network.
export interface ManifestItem { key: string; note: string; restorable: boolean }
export interface BackupView {
  exportedAt: string;
  included: ManifestItem[];
  excluded: ManifestItem[];
  warning: string;
}

export function readBackup(data: unknown): BackupView | null {
  if (!data || typeof data !== 'object') return null;
  const b = data as Record<string, any>;
  if (b.format !== 'openroom-config' || b.version !== 1 || typeof b.exportedAt !== 'string') return null;
  const list = (value: unknown): ManifestItem[] | null => {
    if (!Array.isArray(value)) return null;
    const out: ManifestItem[] = [];
    for (const item of value) {
      if (!item || typeof item.key !== 'string' || typeof item.note !== 'string' || typeof item.restorable !== 'boolean') return null;
      out.push({ key: item.key, note: item.note, restorable: item.restorable });
    }
    return out;
  };
  const included = list(b.manifest?.included);
  const excluded = list(b.manifest?.excluded);
  if (!included || !excluded) return null;
  return { exportedAt: b.exportedAt, included, excluded, warning: typeof b.warning === 'string' ? b.warning : '' };
}
