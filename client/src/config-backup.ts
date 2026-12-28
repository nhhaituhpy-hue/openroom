// RP-54: configuration backup section. Shows what the package contains and
// what it deliberately leaves out, and offers the download.
import { t } from './i18n';
import { readBackup, type BackupView, type ManifestItem } from './config-backup-model';

export function initConfigBackup() {
  const found = document.getElementById('config-backup');
  if (!found) return;
  const section = found;
  const warning = document.getElementById('config-backup-warning')!;
  const included = document.getElementById('config-backup-included')!;
  const excluded = document.getElementById('config-backup-excluded')!;
  const download = document.getElementById('config-backup-download') as HTMLAnchorElement | null;
  const refresh = document.getElementById('config-backup-refresh') as HTMLButtonElement | null;
  let loading = false;

  function fill(list: HTMLElement, items: ManifestItem[]) {
    list.replaceChildren();
    for (const item of items) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = item.key;
      li.append(code, document.createTextNode(` — ${item.note}${item.restorable ? '' : ` ${t('backup.notRestorable')}`}`));
      list.append(li);
    }
  }

  function render(view: BackupView | null) {
    if (!view) {
      warning.textContent = t('backup.unreadable');
      included.replaceChildren();
      excluded.replaceChildren();
      section.dataset.state = 'unmeasured';
      if (download) download.setAttribute('aria-disabled', 'true');
      return;
    }
    section.dataset.state = 'ready';
    warning.textContent = view.warning;
    fill(included, view.included);
    fill(excluded, view.excluded);
    if (download) {
      download.removeAttribute('aria-disabled');
      download.setAttribute('download', `openroom-config-${view.exportedAt.slice(0, 10)}.json`);
    }
  }

  async function load() {
    if (loading) return;
    loading = true;
    if (refresh) refresh.disabled = true;
    try {
      const response = await fetch('/api/admin/config-backup', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      render(response.ok ? readBackup(await response.json().catch(() => null)) : null);
    } catch { render(null); }
    finally {
      loading = false;
      if (refresh) refresh.disabled = false;
    }
  }

  if (refresh) {
    refresh.textContent = t('backup.refresh');
    refresh.addEventListener('click', () => void load());
  }
  if (download) download.setAttribute('href', '/api/admin/config-backup');
  render(null);
  void load();
  return { show() { section.hidden = false; }, reload: load };
}
