// RP-30: save a room's ordinary settings as a template, apply one to create a
// fresh room, or remove a template. Templates never carry guests, secrets,
// invite codes, the public flag or recordings — the server whitelists them.
import { t } from './i18n';
import { readTemplates, type RoomTemplate } from './templates-model';

export function initTemplates() {
  const found = document.getElementById('tpl-list');
  if (!found) return;
  const list: HTMLElement = found;
  const status = document.getElementById('tpl-status')!;
  const rooms = document.getElementById('dash-rooms');
  let templates: RoomTemplate[] = [];

  function paint() {
    list.replaceChildren();
    if (templates.length === 0) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = t('tpl.empty');
      list.append(li);
      return;
    }
    for (const tpl of templates) {
      const li = document.createElement('li');
      li.className = 'tpl-row';
      const label = document.createElement('span');
      const bits = [tpl.waitingRoom ? t('tpl.waiting') : t('tpl.open'), `${tpl.durationMinutes} ${t('tpl.min')}`];
      if (tpl.audience) bits.push(tpl.audience);
      if (tpl.important) bits.push(t('tpl.important'));
      label.textContent = `${tpl.name} — ${bits.join(' · ')}`;
      const use = document.createElement('button');
      use.type = 'button';
      use.className = 'ghost compact';
      use.textContent = t('tpl.use');
      use.addEventListener('click', () => void apply(tpl));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'close compact';
      del.textContent = t('tpl.delete');
      del.addEventListener('click', () => void remove(tpl));
      li.append(label, use, del);
      list.append(li);
    }
  }

  async function refresh() {
    try {
      const response = await fetch('/api/templates', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      const parsed = response.ok ? readTemplates(await response.json().catch(() => null)) : null;
      if (!parsed) { status.textContent = t('tpl.unreadable'); return; }
      templates = parsed;
      paint();
    } catch { status.textContent = t('tpl.unreadable'); }
  }

  async function apply(tpl: RoomTemplate) {
    const name = window.prompt(t('tpl.namePrompt'), tpl.name);
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) { status.textContent = t('tpl.needName'); return; }
    try {
      const response = await fetch('/api/templates/apply', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ id: tpl.id, name: trimmed }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) {
        status.textContent = t('tpl.created', { name: trimmed });
        document.getElementById('dash-refresh')?.click();
      } else {
        status.textContent = t('tpl.failed', { reason: String(data?.error ?? response.status) });
      }
    } catch { status.textContent = t('tpl.failed', { reason: 'network' }); }
  }

  async function remove(tpl: RoomTemplate) {
    if (!window.confirm(t('tpl.deleteConfirm', { name: tpl.name }))) return;
    try {
      const response = await fetch(`/api/templates/${encodeURIComponent(tpl.id)}`, { method: 'DELETE', credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      status.textContent = response.ok ? t('tpl.deleted') : t('tpl.deleteFailed');
      await refresh();
    } catch { status.textContent = t('tpl.deleteFailed'); }
  }

  rooms?.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement | null)?.closest('[data-template]') as HTMLButtonElement | null;
    if (!button) return;
    const roomId = button.dataset.template!;
    const roomName = button.dataset.templateName ?? '';
    const name = window.prompt(t('tpl.savePrompt'), roomName);
    if (name === null) return;
    try {
      const response = await fetch('/api/templates', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ roomId, name: name.trim() }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) { status.textContent = t('tpl.saved'); await refresh(); }
      else status.textContent = t('tpl.failed', { reason: String(data?.error ?? response.status) });
    } catch { status.textContent = t('tpl.failed', { reason: 'network' }); }
  });

  void refresh();
  return { show() { /* part of the dashboard */ } };
}
