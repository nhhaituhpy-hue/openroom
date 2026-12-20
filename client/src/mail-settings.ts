import { mailbox, sender } from './adminFields';
import { lang, t } from './i18n';
import { icon } from './icons';
import { messages, type MailMessage } from './mail-messages';
import './mail-settings.css';

type Settings = {
  provider: 'none' | 'smtp' | 'resend'; source: 'admin' | 'server' | 'locked' | 'none';
  from: string; host?: string; port?: number; canDisable: boolean;
};
const msg = (key: MailMessage) => messages[lang()][key];
const label = (key: MailMessage) => `<span data-mail="${key}"></span>`;
const field = (id: MailMessage, hint: MailMessage | null, maxlength: number, secret = false) => `
  <label><span>${label(id)}</span>
    <input id="mail-${id}" type="${secret ? 'password' : 'text'}" maxlength="${maxlength}"
      autocomplete="${secret ? 'new-password' : 'off'}" autocorrect="off" autocapitalize="none" spellcheck="false"
      aria-invalid="false" aria-describedby="mail-${id}-hint">
    <small id="mail-${id}-hint" class="field-example" ${hint ? `data-mail="${hint}"` : 'data-i18n="example.from"'}></small>
    <span id="mail-${id}-error" class="field-error" aria-live="polite"></span>
  </label>`;

let generation = 0;
let busy = false;
const root = () => document.querySelector<HTMLElement>('#mail-settings')!;
const get = <T extends HTMLElement = HTMLElement>(id: string) => root().querySelector<T>(`#mail-${id}`)!;
const input = (id: string) => get<HTMLInputElement>(id);
function translate() {
  root()?.querySelectorAll<HTMLElement>('[data-mail]').forEach(el => {
    el.textContent = msg(el.dataset.mail as MailMessage);
  });
}
document.addEventListener('openroom:lang', translate);

// Refuse redirects on writes: provider credentials must stay on this origin.
async function request(method: string, body?: unknown): Promise<Settings> {
  const response = await fetch('/api/admin/mail' + (method === 'POST' ? '/test' : ''), {
    method, redirect: 'error', credentials: 'same-origin', cache: 'no-store',
    headers: { 'X-OpenRoom': '1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) throw data?.error;
  return data;
}

function notice(key?: MailMessage, error = false) {
  const el = get('notice');
  el.classList.toggle('error', error);
  el.toggleAttribute('data-pending', key === 'working' || key === 'removing');
  if (key) el.dataset.mail = key;
  else delete el.dataset.mail;
  el.textContent = key ? msg(key) : '';
}

function valid(input: HTMLInputElement, problem?: MailMessage | 'field.from'): false | undefined {
  const error = get(input.id.slice(5) + '-error');
  input.setAttribute('aria-invalid', String(!!problem));
  input.setAttribute('aria-describedby', input.id + '-hint' + (problem ? ` ${error.id}` : ''));
  delete error.dataset.mail;
  delete error.dataset.i18n;
  if (problem === 'field.from') error.dataset.i18n = problem;
  else if (problem) error.dataset.mail = problem;
  error.textContent = problem === 'field.from' ? t(problem) : problem ? msg(problem) : '';
  if (problem) { input.focus(); return false; }
}

function draw(state: Settings, result?: MailMessage) {
  const on = state.provider !== 'none';
  const locked = state.source === 'locked';
  const managed = state.source === 'admin';
  const providerName = state.provider === 'smtp' ? 'SMTP' : 'Resend';
  root().innerHTML = `
    <div class="section-head"><h2>${label('title')}</h2>
      <span class="${on ? 'live-badge' : 'idle-badge'}">${on ? providerName : label('off')}</span></div>
    <div id="mail-summary">
      ${on ? '<strong class="mail-sender" id="mail-sender"></strong>' : `<p>${label('intro')}</p>`}
      ${state.source === 'server' ? `<p>${label('server')}</p>` : ''}
      ${on && !state.canDisable ? `<p>${label('password-required')}</p>` : ''}
      <div class="mail-actions mail-line" ${locked ? 'hidden' : ''}>
        <button type="button" id="mail-edit" class="${on ? 'ghost' : 'tonal'}" aria-controls="mail-form">${icon('edit', 16)}
          ${!on ? label('add') : managed ? '<span data-i18n="admin.config.edit"></span>' : label('replace')}</button>
        <button type="button" id="mail-check" class="ghost" ${on ? '' : 'hidden'}>${icon('mail', 16)}${label('test')}</button>
        <button type="button" id="mail-disable" class="ghost" ${on && state.canDisable ? '' : 'hidden'}>${label('disable')}</button>
      </div>
    </div>
    <form id="mail-form" class="edit-form" hidden novalidate autocomplete="off">
      <div class="mail-grid">
        <label>${label('provider')}<select id="mail-provider"><option value="smtp">SMTP</option><option value="resend">Resend</option></select></label>
        ${field('from', null, 320)}
      </div>
      <div class="mail-grid" id="mail-smtp">
        ${field('host', 'hostHint', 252)}
        <label>${label('port')}<select id="mail-port"><option value="587">587 · STARTTLS</option><option value="465">465 · TLS</option></select></label>
        ${field('user', 'userHint', 254)}${field('password', 'passHint', 1024, true)}
      </div>
      <div id="mail-resend">${field('apiKey', 'keyHint', 153, true)}</div>
      <p id="mail-keep">${label('keep')}</p><p>${label('note')}</p>
      <div class="mail-actions mail-line">
        <button class="primary" id="mail-save" type="submit">${label('save')}</button>
        <button class="ghost" id="mail-test" type="button">${label('test')}</button>
        <button class="ghost" id="mail-cancel" type="button" data-i18n="admin.config.cancel"></button>
      </div>
    </form>
    <p role="status" id="mail-notice"></p>`;
  if (on) get('sender').textContent = state.from;
  root().querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n!); });
  translate();
  notice(locked ? 'locked' : result, locked);
  if (locked) return;
  const form = get<HTMLFormElement>('form');
  const provider = get<HTMLSelectElement>('provider');
  const port = get<HTMLSelectElement>('port');
  const from = input('from'), host = input('host'), user = input('user'), password = input('password'), apiKey = input('apiKey');
  const toggle = () => {
    get('smtp').hidden = provider.value !== 'smtp';
    get('resend').hidden = provider.value !== 'resend';
    get('keep').hidden = !managed || provider.value !== state.provider;
  };
  provider.onchange = () => {
    user.value = password.value = apiKey.value = '';
    toggle();
  };
  get('edit').onclick = () => {
    provider.value = on ? state.provider : 'smtp';
    port.value = String(state.port ?? 587);
    from.value = on ? state.from : '';
    host.value = state.host ?? '';
    toggle();
    get('summary').hidden = true;
    form.hidden = false;
    notice();
    provider.focus();
  };
  get('cancel').onclick = () => { draw(state); get('edit').focus(); };
  form.oninput = e => {
    if (e.target instanceof HTMLInputElement) valid(e.target);
    notice();
  };
  function draft() {
    if (!sender(from.value)) return valid(from, 'field.from');
    const common = { provider: provider.value, from: from.value.trim() };
    const keep = managed && provider.value === state.provider;
    if (provider.value === 'resend') {
      const key = apiKey.value.trim();
      if (!(keep && !key) && !/^re_[A-Za-z0-9_-]{18,150}$/.test(key)) return valid(apiKey, 'invalidKey');
      return { ...common, apiKey: key };
    }
    const name = host.value.trim().toLowerCase();
    if (!mailbox(`x@${name}`)) return valid(host, 'invalidHost');
    if (!keep || name !== state.host || Number(port.value) !== state.port || user.value || password.value) {
      if (!user.value.trim()) return valid(user, 'invalidUser');
      if (!password.value.trim()) return valid(password, 'invalidPass');
    }
    return { ...common, host: name, port: Number(port.value), user: user.value.trim(), password: password.value };
  }
  async function submit(method: 'POST' | 'PUT' | 'DELETE') {
    if (busy) return;
    const body = form.hidden ? undefined : draft();
    if (body === false) return;
    if (method === 'DELETE' && !window.confirm(`${providerName} · ${state.from}\n\n${msg('confirm')}`)) return;
    busy = true;
    const controls = root().querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input,button,select');
    controls.forEach(el => { el.disabled = true; });
    notice(method === 'DELETE' ? 'removing' : 'working');
    try {
      const next = await request(method, body);
      if (method === 'POST') return notice('accepted');
      draw(next, method === 'DELETE' ? 'disabled' : 'saved');
      get('edit').focus();
      document.dispatchEvent(new Event('openroom:mail-changed'));
    } catch (error) {
      notice(typeof error === 'string' && Object.prototype.hasOwnProperty.call(messages.en, error) ? error as MailMessage : 'failed', true);
    } finally {
      busy = false;
      controls.forEach(el => { el.disabled = false; });
    }
  }
  form.onsubmit = e => { e.preventDefault(); void submit('PUT'); };
  get('check').onclick = get('test').onclick = () => void submit('POST');
  get('disable').onclick = () => void submit('DELETE');
}

export async function renderMailSettings(): Promise<void> {
  if (busy || root().querySelector('form:not([hidden])')) return;
  const id = ++generation;
  root().innerHTML = `<p role="status">${label('loading')}</p>`;
  translate();
  try {
    const state = await request('GET');
    if (generation === id) draw(state);
  } catch {
    if (generation !== id) return;
    root().innerHTML = `<p role="alert">${label('failed')}</p><button class="ghost" type="button">${label('retry')}</button>`;
    translate();
    root().querySelector('button')!.onclick = () => void renderMailSettings();
  }
}
