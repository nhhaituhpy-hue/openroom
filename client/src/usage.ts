// RP-53: usage statistics for the administrator — approve a policy first, then
// read daily or monthly aggregates by department. Units and coverage are shown
// with every figure, and a join is labelled a join, not a person.
import { t } from './i18n';
import { formatBytes, policyRequest, readPolicy, readReport, validRetention, type UsagePolicy, type UsageReport } from './usage-model';
import './usage.css';

export function initUsage() {
  const found = document.getElementById('usage');
  if (!found) return;
  const section = found;
  const form = document.getElementById('usage-policy-form') as HTMLFormElement | null;
  const enabled = document.getElementById('usage-enabled') as HTMLInputElement | null;
  const retention = document.getElementById('usage-retention') as HTMLInputElement | null;
  const save = document.getElementById('usage-save') as HTMLButtonElement | null;
  const note = document.getElementById('usage-policy-note') as HTMLElement | null;
  const range = document.getElementById('usage-range') as HTMLSelectElement | null;
  const date = document.getElementById('usage-date') as HTMLInputElement | null;
  const department = document.getElementById('usage-department') as HTMLSelectElement | null;
  const show = document.getElementById('usage-show') as HTMLButtonElement | null;
  const totals = document.getElementById('usage-totals') as HTMLElement | null;
  const coverage = document.getElementById('usage-coverage') as HTMLElement | null;
  const table = document.getElementById('usage-rows') as HTMLTableSectionElement | null;
  if (!form || !enabled || !retention || !save || !note || !range || !date || !department || !show || !totals || !coverage || !table) return;
  let policy: UsagePolicy | null = null;
  let busy = false;

  function today() {
    return new Date().toISOString().slice(0, 10);
  }
  function setDate() {
    date!.value = range!.value === 'month' ? today().slice(0, 7) : today();
  }
  function policyNote() {
    note!.textContent = policy ? t(policy.enabled ? 'usage.policyOn' : 'usage.policyOff', { days: String(policy.retentionDays) }) : '';
    save!.disabled = busy || !policy || !validRetention(Number(retention!.value));
  }
  function render(report: UsageReport | null) {
    table!.replaceChildren();
    if (!report) {
      totals!.textContent = t('usage.unreadable');
      coverage!.textContent = '';
      return;
    }
    const avg = report.totals.avgRttMs === null ? t('usage.rttUnknown') : `${report.totals.avgRttMs} ms`;
    totals!.textContent = t('usage.totals', {
      joins: String(report.totals.joins), sent: formatBytes(report.totals.sentBytes), received: formatBytes(report.totals.receivedBytes),
      avg, samples: String(report.totals.rttSamples),
    });
    coverage!.textContent = t('usage.coverage', {
      days: String(report.coverage.daysWithData), requested: String(report.coverage.requestedDays),
      first: report.coverage.firstDay ?? '—', last: report.coverage.lastDay ?? '—',
    });
    const selected = report.departmentId;
    if (department!.dataset.filled !== '1') {
      department!.replaceChildren();
      const all = document.createElement('option');
      all.value = '';
      all.textContent = t('usage.allDepartments');
      department!.append(all);
      for (const item of report.departments) {
        const option = document.createElement('option');
        option.value = item.id;
        option.textContent = item.name;
        department!.append(option);
      }
      department!.dataset.filled = '1';
    }
    department!.value = selected ?? '';
    for (const row of report.rows) {
      if (!row.joins && !row.sentBytes && !row.receivedBytes && !row.rttSamples) continue;
      const tr = document.createElement('tr');
      const cells = [
        row.day, String(row.joins), formatBytes(row.sentBytes), formatBytes(row.receivedBytes),
        row.avgRttMs === null ? t('usage.rttUnknown') : `${row.avgRttMs} ms`, String(row.rttSamples),
      ];
      for (const text of cells) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      table!.append(tr);
    }
    if (!table!.children.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.textContent = t('usage.empty');
      tr.append(td);
      table!.append(tr);
    }
  }

  async function loadPolicy() {
    try {
      const response = await fetch('/api/admin/usage-policy', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      policy = response.ok ? readPolicy(await response.json().catch(() => null)) : null;
    } catch { policy = null; }
    if (policy) {
      enabled!.checked = policy.enabled;
      retention!.value = String(policy.retentionDays);
    }
    policyNote();
  }

  async function loadReport() {
    if (busy) return;
    busy = true;
    show!.disabled = true;
    try {
      const params = new URLSearchParams({ range: range!.value, date: date!.value });
      if (department!.value) params.set('department', department!.value);
      const response = await fetch(`/api/admin/usage?${params}`, { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      render(response.ok ? readReport(await response.json().catch(() => null)) : null);
    } catch { render(null); }
    finally { busy = false; show!.disabled = false; policyNote(); }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!policy || busy) return;
    const request = policyRequest(policy, enabled!.checked, Number(retention!.value));
    if (!request) { policyNote(); return; }
    busy = true;
    policyNote();
    try {
      const response = await fetch('/api/admin/usage-policy', {
        method: 'PUT', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }, body: JSON.stringify(request),
      });
      policy = response.ok ? readPolicy(await response.json().catch(() => null)) : null;
      if (policy) { enabled!.checked = policy.enabled; retention!.value = String(policy.retentionDays); }
    } catch { policy = null; }
    busy = false;
    policyNote();
    await loadReport();
  });
  range.addEventListener('change', () => { setDate(); void loadReport(); });
  show.addEventListener('click', () => void loadReport());

  setDate();
  void loadPolicy().then(() => loadReport());
  return { show() { section.hidden = false; }, reload: loadReport };
}
