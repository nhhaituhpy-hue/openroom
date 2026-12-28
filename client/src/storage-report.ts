// RP-51: shows how much room the recording store has left and warns the
// administrator. It only reads the report: no button here deletes anything.
import { t } from './i18n';
import { readStorageReport, storageSummary } from './storage-report-model';
import './storage-report.css';

export function initStorageReport() {
  const found = document.getElementById('disk-space');
  if (!found) return;
  const section = found;
  const summary = document.getElementById('disk-space-summary')!;
  const warning = document.getElementById('disk-space-warning')!;
  const refresh = document.getElementById('disk-space-refresh') as HTMLButtonElement | null;
  let loading = false;

  function render(report: ReturnType<typeof readStorageReport>) {
    const { level, params } = storageSummary(report);
    summary.textContent = report.ok ? t('disk.summary', params) : '';
    warning.textContent = level === 'ok' ? '' : t(level === 'unmeasured' ? 'disk.unmeasured' : `disk.${level}`);
    warning.dataset.level = level;
    warning.hidden = level === 'ok';
    section.dataset.level = level;
  }

  async function load() {
    if (loading) return;
    loading = true;
    if (refresh) refresh.disabled = true;
    try {
      const response = await fetch('/api/admin/storage', {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' },
      });
      render(response.ok ? readStorageReport(await response.json().catch(() => null)) : { ok: false, reason: 'unmeasured' });
    } catch {
      render({ ok: false, reason: 'unmeasured' });
    } finally {
      loading = false;
      if (refresh) refresh.disabled = false;
    }
  }

  if (refresh) {
    refresh.textContent = t('disk.refresh');
    refresh.addEventListener('click', () => void load());
  }
  render({ ok: false, reason: 'unmeasured' });
  void load();
  return { reload: load };
}
