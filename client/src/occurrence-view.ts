// RP-26: the dialog for one occurrence of a series — move it to another time
// on the same day, or cancel just that occurrence. The other occurrences, and
// the source of the series, are never touched; a running room is refused by
// the server.
import './occurrence.css';
import { t } from './i18n';
import { localParts, sameDay, utcFromLocal } from './occurrence-model';

export function initOccurrences(reload: () => void) {
  const dialog = document.getElementById('occurrence-dialog') as HTMLDialogElement | null;
  if (!dialog) return;
  const dialogEl: HTMLDialogElement = dialog;
  const title = document.getElementById('occ-title')!;
  const time = document.getElementById('occ-time') as HTMLInputElement | null;
  const status = document.getElementById('occ-status')!;
  const move = document.getElementById('occ-move') as HTMLButtonElement | null;
  const cancel = document.getElementById('occ-cancel') as HTMLButtonElement | null;
  const close = document.getElementById('occ-close') as HTMLButtonElement | null;
  if (!time || !move || !cancel) return;
  const timeEl: HTMLInputElement = time;
  const moveEl: HTMLButtonElement = move;
  const cancelEl: HTMLButtonElement = cancel;
  let current: { seriesId: string; seriesDay: string; name: string; duration: number } | null = null;
  let busy = false;

  function open(button: HTMLElement) {
    const seriesId = button.dataset.seriesId ?? '';
    const seriesDay = button.dataset.seriesDay ?? '';
    const scheduledAt = Number(button.dataset.scheduledAt ?? '0');
    if (!seriesId || !seriesDay || !scheduledAt) return;
    current = { seriesId, seriesDay, name: button.dataset.occurrenceName ?? '', duration: Number(button.dataset.duration ?? '60') };
    title.textContent = t('occ.title', { name: current.name });
    timeEl.value = localParts(scheduledAt).time;
    status.textContent = '';
    if (!dialogEl.open) dialogEl.showModal();
  }

  document.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest('[data-occurrence]') as HTMLElement | null;
    if (button) open(button);
  });

  async function send(payload: Record<string, unknown>, done: string) {
    if (busy || !current) return;
    busy = true;
    moveEl.disabled = true;
    cancelEl.disabled = true;
    try {
      const response = await fetch('/api/series/edit', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ seriesId: current.seriesId, day: current.seriesDay, ...payload }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) { status.textContent = done; reload(); }
      else if (data?.error === 'in-progress') status.textContent = t('occ.inProgress');
      else if (data?.error === 'not-found') status.textContent = t('occ.notFound');
      else status.textContent = t('occ.failed', { reason: String(data?.error ?? response.status) });
    } catch { status.textContent = t('occ.failed', { reason: 'network' }); }
    busy = false;
    moveEl.disabled = false;
    cancelEl.disabled = false;
  }

  moveEl.addEventListener('click', async () => {
    if (!current) return;
    const local = localParts(Number(document.querySelector<HTMLElement>('[data-occurrence]')?.dataset.scheduledAt ?? '0'));
    const picked = timeEl.value;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(picked)) { status.textContent = t('occ.needTime'); return; }
    const utc = utcFromLocal(local.day, picked, -new Date().getTimezoneOffset());
    if (!utc) { status.textContent = t('occ.needTime'); return; }
    if (!sameDay(utc.day, current.seriesDay)) { status.textContent = t('occ.crossesDay'); return; }
    await send({ action: 'reschedule', timeOfDay: utc.time, durationMinutes: current.duration }, t('occ.moved'));
  });

  cancelEl.addEventListener('click', async () => {
    if (!current) return;
    if (!window.confirm(t('occ.cancelConfirm', { name: current.name }))) return;
    await send({ action: 'cancel' }, t('occ.cancelled'));
  });

  close?.addEventListener('click', () => dialogEl.close());
  dialogEl.addEventListener('click', (event) => { if (event.target === dialogEl) dialogEl.close(); });
}
