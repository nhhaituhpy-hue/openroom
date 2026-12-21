import { api } from './api';
import { t } from './i18n';
import { hostText, type HostKey } from './host-copy';
import { passwordRequest, type PasswordErrors } from './host-model';

export function bindPassword() {
  let token: string | null | undefined;
  let activating = false;
  const dialog = document.querySelector<HTMLDialogElement>('#host-password-dialog')!;
  const form = document.querySelector<HTMLFormElement>('#host-password-form')!;
  const get = (key: string) => document.getElementById(`host-${key}`)!;
  const fields = {
    current: get('current') as HTMLInputElement,
    password: get('password') as HTMLInputElement,
    repeat: get('repeat') as HTMLInputElement,
  };
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const status = get('password-status');
  const signIn = () => location.replace('/?tab=host');
  let errors: PasswordErrors = {};
  let failure: HostKey | undefined;
  let pending = false;

  function feedback(focus = false) {
    let first: HTMLElement | undefined;
    for (const key of keys) {
      const input = fields[key];
      const code = errors[key];
      const error = get(`${key}-error`);
      error.textContent = code ? hostText(code) : '';
      input.setAttribute('aria-invalid', String(!!code));
      input.setAttribute('aria-describedby', `${input.id}-hint` + (code ? ` ${error.id}` : ''));
      if (code && !first) first = input;
    }
    status.textContent = failure ? hostText(failure) : '';
    get('password-submit').textContent = hostText(pending ? 'saving' : activating ? 'savePassword' : 'change');
    if (focus) (first ?? status).focus();
  }

  function translate() {
    get('password-title').textContent = hostText(activating ? 'activate' : 'change');
    get('password-note').textContent = hostText(activating ? 'activationNote' : 'changeNote');
    get('password-back').textContent = activating ? hostText('signIn') : t('home.cancel');
    feedback();
  }

  function busy(value: boolean) {
    pending = value;
    form.setAttribute('aria-busy', String(value));
    form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('button, input').forEach(el => el.disabled = value);
    fields.current.disabled = value || activating;
  }

  function clear() {
    form.reset();
    if (activating) token = null;
  }

  function open() {
    errors = {};
    failure = token === null ? 'invalidLink' : undefined;
    get('current-field').hidden = activating;
    get('password-field').hidden = get('repeat-field').hidden = get('password-submit').hidden =
      get('password-note').hidden = token === null;
    busy(false);
    translate();
    dialog.showModal();
    (token === null ? get('password-cancel') : activating ? fields.password : fields.current).focus();
  }

  const request = () => passwordRequest(token, {
    current: fields.current.value, password: fields.password.value, repeat: fields.repeat.value,
  });
  form.oninput = () => {
    failure = undefined;
    const next = request().errors;
    for (const key of keys) if (errors[key]) errors[key] = next?.[key];
    feedback();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (pending || !dialog.open || token === null) return;
    failure = undefined;
    const result = request();
    errors = result.errors ?? {};
    if (!result.body) return feedback(true);
    busy(true);
    feedback();
    try {
      const reply = await api<{ ok?: boolean; error?: string }>(result.path, { method: 'POST', body: result.body });
      if (reply.ok === true && !reply.error) {
        clear();
        return signIn();
      }
      if (reply.error === 'invalid-activation' && activating) {
        clear();
        failure = 'invalidLink';
        get('password-field').hidden = get('repeat-field').hidden = get('password-submit').hidden = get('password-note').hidden = true;
      } else if (reply.error === 'invalid-password') errors.password = 'weak';
      else if (reply.error === 'invalid-login' && !activating) errors.current = 'incorrect';
      else if (reply.error === 'unauthorized' && !activating) { clear(); return signIn(); }
      else if (reply.error === 'account-disabled') failure = 'inactive';
      else if (reply.error === 'rate-limited') failure = 'limited';
      else failure = 'unconfirmed';
    } catch { failure = 'unconfirmed'; }
    busy(false);
    feedback(true);
  };
  function cancel() {
    if (pending) return;
    clear();
    if (activating) signIn();
    else dialog.close();
  }
  get('password-cancel').onclick = cancel;
  dialog.oncancel = event => { event.preventDefault(); cancel(); };
  document.addEventListener('openroom:lang', translate);
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  get('change').onclick = open;
  return (link: string | null) => {
    if (pending) return;
    clear();
    activating = true;
    token = link;
    open();
  };
}
