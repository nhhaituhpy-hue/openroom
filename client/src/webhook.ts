// RP-58: the admin form for the n8n webhook: destination, on/off, test send,
// and the recent delivery list (event id, result).
import { t } from './i18n';
import { readWebhook, type WebhookDelivery, type WebhookView } from './webhook-model';

export function initWebhook() {
  const found = document.getElementById('webhook');
  if (!found) return;
  const section = found;
  const url = document.getElementById('webhook-url') as HTMLInputElement | null;
  const enabled = document.getElementById('webhook-enabled') as HTMLInputElement | null;
  const save = document.getElementById('webhook-save') as HTMLButtonElement | null;
  const test = document.getElementById('webhook-test') as HTMLButtonElement | null;
  const status = document.getElementById('webhook-status')!;
  const list = document.getElementById('webhook-deliveries')!;
  if (!url || !enabled || !save || !test) return;
  const urlEl: HTMLInputElement = url;
  const enabledEl: HTMLInputElement = enabled;
  const saveEl: HTMLButtonElement = save;
  const testEl: HTMLButtonElement = test;
  let current: WebhookView | null = null;
  let busy = false;

  function sync() {
    saveEl.disabled = busy || !current;
    testEl.disabled = busy || !current || !current.url;
  }

  function renderDeliveries(items: WebhookDelivery[]) {
    list.replaceChildren();
    for (const d of items) {
      const li = document.createElement('li');
      const when = new Date(d.at).toISOString().replace('T', ' ').slice(0, 19);
      const outcome = d.ok ? t('webhook.ok') : t('webhook.failed', { reason: d.error ?? (d.status ? `HTTP ${d.status}` : '?') });
      li.textContent = `${when} — ${d.test ? t('webhook.testLabel') : 'meeting.ended'} — ${outcome} — ${d.eventId}`;
      list.append(li);
    }
  }

  function render(view: WebhookView | null) {
    current = view;
    if (!view) {
      status.textContent = t('webhook.unreadable');
      sync();
      return;
    }
    if (document.activeElement !== urlEl) urlEl.value = view.url;
    enabledEl.checked = view.enabled;
    renderDeliveries(view.deliveries);
    sync();
  }

  async function refresh() {
    try {
      const response = await fetch('/api/admin/webhook', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      render(response.ok ? readWebhook(await response.json().catch(() => null)) : null);
    } catch { render(null); }
  }

  saveEl.addEventListener('click', async () => {
    if (busy || !current) return;
    busy = true;
    sync();
    try {
      const response = await fetch('/api/admin/webhook', {
        method: 'PUT', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ enabled: enabledEl.checked, url: urlEl.value.trim(), revision: current.revision }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) {
        render(readWebhook({ ...data, deliveries: current.deliveries }));
        status.textContent = t('webhook.saved');
      } else {
        const error = data?.error;
        status.textContent = t(error === 'stale' ? 'webhook.stale' : error === 'blocked-host' ? 'webhook.blocked' : error === 'invalid-url' ? 'webhook.invalidUrl' : 'webhook.saveFailed');
      }
    } catch { status.textContent = t('webhook.saveFailed'); }
    busy = false;
    sync();
  });

  testEl.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    sync();
    try {
      const response = await fetch('/api/admin/webhook/test', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }, body: '{}' });
      const data = await response.json().catch(() => null);
      if (data?.ok === true) status.textContent = t('webhook.testOk', { id: String(data.eventId) });
      else if (data?.error === 'no-url') status.textContent = t('webhook.noUrl');
      else status.textContent = t('webhook.testFailed', { reason: String(data?.error ?? data?.status ?? '?') });
      await refresh();
    } catch { status.textContent = t('webhook.testFailed', { reason: 'network' }); }
    busy = false;
    sync();
  });

  render(null);
  void refresh();
  return { show() { section.hidden = false; } };
}
