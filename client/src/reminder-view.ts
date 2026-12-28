// RP-32: the reminder dialog for one scheduled room — opt-in, a lead time,
// and an honest note that the reminder goes to the host's mailbox.
import { t } from './i18n';
import { REMINDER_LEADS, leadLabel, readReminder, type ReminderSetting } from './reminder-model';

export function initReminders() {
  const dialog = document.getElementById('reminder-dialog') as HTMLDialogElement | null;
  const rooms = document.getElementById('dash-rooms');
  if (!dialog || !rooms) return;
  const title = document.getElementById('remind-title')!;
  const note = document.getElementById('remind-note')!;
  const enabled = document.getElementById('reminder-enabled') as HTMLInputElement | null;
  const lead = document.getElementById('reminder-lead') as HTMLSelectElement | null;
  const save = document.getElementById('remind-save') as HTMLButtonElement | null;
  const status = document.getElementById('remind-status')!;
  const close = document.getElementById('remind-close') as HTMLButtonElement | null;
  if (!enabled || !lead || !save) return;
  const dialogEl: HTMLDialogElement = dialog;
  const enabledEl: HTMLInputElement = enabled;
  const leadEl: HTMLSelectElement = lead;
  const saveEl: HTMLButtonElement = save;
  let roomId = '';
  let roomName = '';
  let busy = false;

  if (leadEl.options.length === 0) {
    for (const minutes of REMINDER_LEADS) {
      const option = document.createElement('option');
      option.value = String(minutes);
      option.textContent = leadLabel(minutes);
      leadEl.append(option);
    }
  }

  function open(id: string, name: string, current: ReminderSetting | null, hostEmail: string) {
    roomId = id;
    roomName = name;
    title.textContent = t('remind.title', { name });
    note.textContent = t('remind.note', { email: hostEmail || '—' });
    enabledEl.checked = current?.enabled === true;
    leadEl.value = String(current?.leadMinutes ?? 15);
    status.textContent = '';
    if (!dialogEl.open) dialogEl.showModal();
  }

  rooms.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement | null)?.closest('[data-reminder]') as HTMLButtonElement | null;
    if (!button) return;
    open(button.dataset.reminder!, button.dataset.reminderName ?? '', readReminder({
      enabled: button.dataset.reminderEnabled === '1', leadMinutes: Number(button.dataset.reminderLead),
    }), button.dataset.reminderHost ?? '');
  });

  saveEl.addEventListener('click', async () => {
    if (busy || !roomId) return;
    busy = true;
    saveEl.disabled = true;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/reminder`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ enabled: enabledEl.checked, leadMinutes: Number(leadEl.value) }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) status.textContent = t('remind.saved');
      else if (data?.error === 'not-scheduled') status.textContent = t('remind.notScheduled');
      else status.textContent = t('remind.failed', { reason: String(data?.error ?? response.status) });
    } catch { status.textContent = t('remind.failed', { reason: 'network' }); }
    busy = false;
    saveEl.disabled = false;
  });

  close?.addEventListener('click', () => dialogEl.close());
  dialogEl.addEventListener('click', (event) => { if (event.target === dialogEl) dialogEl.close(); });
  return { show() { /* opened from a room row */ } };
}
