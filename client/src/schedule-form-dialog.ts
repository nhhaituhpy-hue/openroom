import { api } from './api';
import { t } from './i18n';
import { generateKey, roomKey } from './sframe';
import { localDate, scheduleDraft, scheduleRequest, type ScheduleErrors, type ScheduleRoom } from './schedule-form';
import { scheduleText } from './schedule-form-copy';

const get = <T extends HTMLElement>(id: string) => document.getElementById(`sched-${id}`) as T;
const input = (id: string) => get<HTMLInputElement>(id);
const dialog = document.querySelector<HTMLDialogElement>('#schedule-dialog')!;
const form = get<HTMLFormElement>('form');
const status = get('status');
const secret = input('key');
const protect = input('e2ee');
const publish = input('public');
const fields = {
  name: input('name'), date: input('date'), time: input('time'), duration: input('duration'),
  audience: input('audience'), description: get<HTMLTextAreaElement>('desc'), e2ee: protect,
};
type Field = keyof typeof fields;
type Errors = ScheduleErrors & { e2ee?: string };
const keys = Object.keys(fields) as Field[];
const failureFields: Record<string, Field[]> = {
  'invalid-room-name': ['name'], 'invalid-audience': ['audience'], 'invalid-description': ['description'],
  'invalid-duration': ['duration'], 'invalid-expiry': ['time'], 'invalid-schedule': ['date', 'time'],
  'invalid-public-text': ['name', 'audience'], 'invalid-e2ee': ['e2ee'],
};

export function bindSchedule(admin: boolean, privateValues: () => string[], saved: (roomId?: string) => void) {
  let room: ScheduleRoom | undefined;
  let pending = false;
  let failure = '';
  let errors: Errors = {};

  function feedback(focus = false) {
    let first: HTMLElement | undefined;
    for (const key of keys) {
      const field = fields[key];
      const error = document.getElementById(field.dataset.error!)!;
      const code = errors[key];
      error.textContent = !code ? '' : key === 'e2ee' ? t('secure.failed') : scheduleText(code);
      field.setAttribute('aria-invalid', String(!!code));
      field.setAttribute('aria-describedby', `${field.id}-hint` + (code ? ` ${error.id}` : ''));
      if (code && !first) first = field;
    }
    status.textContent = pending ? (room ? scheduleText('saving') : t('home.schedule.creating'))
      : failure ? scheduleText(failure) : '';
    if (focus) (first ?? status).focus();
  }

  function translate() {
    document.querySelectorAll<HTMLElement>('[data-sched]').forEach(el => {
      el.textContent = scheduleText(el.dataset.sched!);
    });
    get('zone').textContent = `${scheduleText('zone')}: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    get('title').textContent = room ? scheduleText('edit') : t('home.schedule.title');
    get('submit').textContent = room ? scheduleText('save') : t('home.schedule.submit');
    feedback();
  }
  translate();
  document.addEventListener('openroom:lang', translate);

  function resetKey() {
    secret.value = '';
    protect.checked = false;
    get('secret').hidden = true;
  }
  protect.onchange = () => {
    delete errors.e2ee;
    if (!protect.checked) resetKey();
    else if (!crypto.subtle || !('RTCRtpScriptTransform' in window) || !/Chrom(e|ium)\//.test(navigator.userAgent)) {
      errors.e2ee = 'invalid-e2ee';
    } else {
      secret.value = generateKey();
      get('secret').hidden = false;
      secret.focus();
      secret.select();
    }
    feedback();
  };

  function request() {
    return scheduleRequest({
      name: fields.name.value, date: fields.date.value, time: fields.time.value, duration: fields.duration.value,
      audience: fields.audience.value, description: fields.description.value,
      important: input('important').checked, publicSchedule: publish.checked,
    }, { admin, room, now: Date.now(), secret: secret.value, privateValues: publish.checked ? privateValues() : [] });
  }

  // Only re-check existing messages while typing. Avoid moving the submit button on blur.
  form.addEventListener('input', event => {
    const target = event.target;
    if (pending || target === protect) return;
    failure = '';
    if (Object.keys(errors).length) {
      const current = request().errors;
      for (const key of keys) {
        if (key === 'e2ee' || !errors[key]) continue;
        if (target === fields[key] || (target === publish && errors[key] === 'invalid-public-text') ||
            (['date', 'time'].includes(key) && (target === fields.date || target === fields.time))) {
          if (current?.[key]) errors[key] = current[key];
          else delete errors[key];
        }
      }
    }
    feedback();
  });

  function busy(value: boolean) {
    pending = value;
    form.setAttribute('aria-busy', String(value));
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement>('input, textarea, button')
      .forEach(el => { el.disabled = value; });
    publish.disabled = value || !admin;
    get<HTMLFieldSetElement>('access').disabled = value || !!room;
    feedback();
  }

  async function submit() {
    if (pending || !dialog.open) return;
    const result = request();
    failure = '';
    errors = result.errors ?? {};
    const protectedRoom = !room && protect.checked;
    if (protectedRoom && !secret.value) errors.e2ee = 'invalid-e2ee';
    if (!result.body || errors.e2ee) return feedback(true);
    busy(true);
    let e2ee: string | undefined;
    if (protectedRoom) {
      try { e2ee = (await roomKey(secret.value)).check; }
      catch {
        errors.e2ee = 'invalid-e2ee';
        busy(false);
        return feedback(true);
      }
    }
    try {
      // Never spread the room or serialize the form: edit only the seven schedule fields.
      const body = room ? result.body : { ...result.body, waitingRoom: input('wait').checked, e2ee };
      const reply = await api<{ ok?: boolean; inviteCode?: string; e2ee?: string; error?: string }>(form.action,
        { method: 'POST', body });
      if (reply.error) {
        const code = reply.error;
        if (Object.prototype.hasOwnProperty.call(failureFields, code)) {
          for (const key of failureFields[code]) errors[key] = code;
        } else failure = code === 'e2ee-conflict' ? 'conflict' : code;
      } else if (reply.ok !== true || (!room && (!reply.inviteCode || reply.e2ee !== e2ee))) failure = 'failed';
    } catch { failure = 'failed'; }
    busy(false);
    if (failure || Object.keys(errors).length) return feedback(true);
    resetKey();
    dialog.close();
    saved(room?.roomId);
  }

  form.onsubmit = event => { event.preventDefault(); void submit(); };
  dialog.oncancel = event => { if (pending) event.preventDefault(); };
  dialog.onclose = () => { if (!dialog.open) resetKey(); };
  for (const id of ['cancel', 'dismiss']) get(id).onclick = () => { if (!pending) dialog.close(); };

  return function openSchedule(edit?: ScheduleRoom, day?: string) {
    if (pending || dialog.open || (edit && (!admin || !edit.scheduledAt))) return;
    room = edit;
    form.action = room ? `/api/rooms/${encodeURIComponent(room.roomId)}/schedule` : '/api/rooms';
    form.reset();
    resetKey();
    errors = {};
    failure = '';
    const draft = scheduleDraft(Date.now(), room, day);
    fields.name.value = draft.name;
    fields.date.min = room ? '' : localDate(new Date());
    fields.date.value = draft.date;
    fields.time.value = draft.time;
    fields.duration.value = draft.duration;
    fields.audience.value = draft.audience;
    fields.description.value = draft.description;
    input('important').checked = draft.important;
    publish.checked = admin && draft.publicSchedule;
    get('publishing').hidden = !admin;
    get('access').hidden = !!room;
    get('edit-note').hidden = !room;
    busy(false);
    translate();
    dialog.showModal();
    dialog.scrollTop = form.querySelector('.sched-content')!.scrollTop = 0;
  };
}
