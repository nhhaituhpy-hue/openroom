import { api } from './api';
import { canReschedule, rescheduleRequest, type DepartmentRoom, type HostAccount } from './host-model';
import { hostText } from './host-copy';
import { scheduleDraft, type ScheduleErrors } from './schedule-form';
import { scheduleText } from './schedule-form-copy';

export function bindReschedule(account: HostAccount, saved: (id: string) => Promise<void>) {
  const dialog = document.querySelector<HTMLDialogElement>('#host-time-dialog')!;
  const form = document.querySelector<HTMLFormElement>('#host-time-form')!;
  const status = document.getElementById('host-time-status')!;
  const keys = ['date', 'time', 'duration'] as const;
  const field = (key: typeof keys[number]) => document.getElementById(`host-${key}`) as HTMLInputElement;
  let room: DepartmentRoom;
  let pending = false;
  let errors: ScheduleErrors = {};
  let failure = '';

  function feedback(focus = false) {
    let first: HTMLInputElement | undefined;
    for (const key of keys) {
      const input = field(key);
      const code = errors[key];
      const error = document.getElementById(input.dataset.error!)!;
      error.textContent = code ? scheduleText(code) : '';
      input.setAttribute('aria-invalid', String(!!code));
      input.setAttribute('aria-describedby', `${input.id}-hint` + (code ? ` ${error.id}` : ''));
      if (code && !first) first = input;
    }
    status.textContent = !failure ? '' : failure === 'forbidden' ? hostText('forbidden')
      : failure === 'conflict' || failure === 'stale-schedule' ? hostText('stale')
      : scheduleText(failure === 'room-busy' ? 'in-progress' : failure);
    document.getElementById('host-zone')!.textContent = `${scheduleText('zone')}: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    document.getElementById('host-time-submit')!.textContent = scheduleText(pending ? 'saving' : 'save');
    if (focus) (first ?? status).focus();
  }
  function busy(value: boolean) {
    pending = value;
    form.setAttribute('aria-busy', String(value));
    form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input').forEach(el => el.disabled = value);
  }
  const request = () => rescheduleRequest(account, room, {
    date: field('date').value, time: field('time').value, duration: field('duration').value,
  }, Date.now());
  form.oninput = () => {
    failure = '';
    const next = request().errors;
    for (const key of keys) if (errors[key]) errors[key] = next?.[key];
    feedback();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!dialog.open || pending) return;
    const result = request();
    errors = result.errors ?? {};
    failure = result.failure ?? '';
    if (!result.body) return feedback(true);
    busy(true);
    feedback();
    try {
      const reply = await api<{ ok?: boolean; error?: string }>(`/api/rooms/${encodeURIComponent(room.roomId)}/schedule`,
        { method: 'POST', body: result.body });
      if (reply.error === 'unauthorized') return location.replace('/?tab=host');
      if (reply.error === 'invalid-duration') errors.duration = reply.error;
      else if (reply.error === 'invalid-expiry') errors.time = reply.error;
      else if (reply.error === 'invalid-schedule') errors.date = errors.time = reply.error;
      else if (reply.error || reply.ok !== true) failure = reply.error || 'failed';
    } catch { failure = 'failed'; }
    busy(false);
    if (failure || Object.keys(errors).length) return feedback(true);
    dialog.close();
    await saved(room.roomId);
  };
  document.getElementById('host-time-cancel')!.onclick = () => { if (!pending) dialog.close(); };
  dialog.oncancel = event => { if (pending) event.preventDefault(); };
  document.addEventListener('openroom:lang', () => feedback());
  return (target: DepartmentRoom) => {
    if (!canReschedule(account, target) || pending || dialog.open) return;
    room = target;
    errors = {};
    failure = '';
    document.getElementById('host-time-name')!.textContent = room.name;
    const draft = scheduleDraft(Date.now(), room);
    for (const key of keys) field(key).value = draft[key];
    feedback();
    dialog.showModal();
    field('date').focus();
  };
}
