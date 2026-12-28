// RP-52: shows host CPU, memory and per-worker load to the administrator,
// with the measurement scope spelled out and "unknown" wherever a reading is
// missing or stale. Read-only.
import { t } from './i18n';
import { readResources, type ResourcesView, type Worker } from './resources-model';
import './resources.css';

function bytes(value: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = value, u = 0;
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u += 1; }
  return `${n >= 100 || u === 0 ? Math.round(n) : n.toFixed(1)} ${units[u]}`;
}

export function initResources() {
  const found = document.getElementById('resources');
  if (!found) return;
  const section = found;
  const host = document.getElementById('resources-host')!;
  const scope = document.getElementById('resources-scope')!;
  const list = document.getElementById('resources-workers')!;
  const refresh = document.getElementById('resources-refresh') as HTMLButtonElement | null;
  let loading = false;

  function workerText(worker: Worker): string {
    const cpu = worker.cpuPercent === null ? t('res.workerUnknown') : `${worker.cpuPercent}%`;
    return t('res.workerLine', { n: String(worker.index + 1), cpu, rooms: String(worker.rooms), peers: String(worker.peers) });
  }

  function render(view: ResourcesView) {
    list.replaceChildren();
    if (view.state === 'unmeasured') {
      host.textContent = '';
      scope.textContent = '';
      section.dataset.state = 'unmeasured';
      const item = document.createElement('li');
      item.textContent = t('res.unmeasured');
      list.append(item);
      return;
    }
    section.dataset.state = 'measured';
    const cpu = view.cpu.unknown ? t('res.cpuUnknown') : t('res.cpuLine', { percent: String(view.cpu.percent) });
    const memory = view.memory.unknown
      ? t('res.memUnknown')
      : t('res.memLine', { used: bytes(view.memory.usedBytes!), total: bytes(view.memory.totalBytes!) });
    host.textContent = `${cpu} · ${memory}`;
    const s = view.sampling;
    scope.textContent = s
      ? t('res.scope', { interval: String(Math.round(s.workerIntervalMs / 1000)), stale: String(Math.round(s.workerStaleMs / 1000)) })
      : t('res.scopeNoTiming');
    if (!view.workers.length) {
      const item = document.createElement('li');
      item.textContent = t('res.noWorkers');
      list.append(item);
      return;
    }
    for (const worker of view.workers) {
      const item = document.createElement('li');
      item.textContent = workerText(worker);
      list.append(item);
    }
  }

  async function load() {
    if (loading) return;
    loading = true;
    if (refresh) refresh.disabled = true;
    try {
      const response = await fetch('/api/admin/resources', {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' },
      });
      render(response.ok ? readResources(await response.json().catch(() => null)) : { state: 'unmeasured' });
    } catch {
      render({ state: 'unmeasured' });
    } finally {
      loading = false;
      if (refresh) refresh.disabled = false;
    }
  }

  if (refresh) {
    refresh.textContent = t('res.refresh');
    refresh.addEventListener('click', () => void load());
  }
  render({ state: 'unmeasured' });
  void load();
  // Two readings are needed for a CPU number; the next poll supplies the second.
  const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 15_000);
  window.addEventListener('pagehide', () => window.clearInterval(timer), { once: true });
  return { reload: load };
}
