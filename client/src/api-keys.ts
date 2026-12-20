import { lang } from './i18n';
import { activityLabel, messages, template, type Message } from './api-keys-view';
import {
  createKey, keyDraft, listKeys, oneTimeDisplay, revokeKey, rotateKey,
  type Invalid, type KeyList, type PublicKey,
} from './api-keys-client';
import './api-keys.css';

type Action = 'rotate' | 'revoke';
const msg = (key: Message) => messages[lang()][key];
const problems = ['invalid-name', 'invalid-expiry', 'invalid-scopes', 'unauthorized', 'limit',
  'not-found', 'storage', 'invalid-request'] as const;
const problem = (reason: unknown, fallback: Message) => problems.find(code => reason === code) ?? fallback;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export function initApiKeys(root: HTMLElement) {
  // Mount before initI18n so the shared SVG renderer also handles this panel.
  root.innerHTML = template;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#key-${id}`)!;
  const button = (id: string) => get<HTMLButtonElement>(id);
  const form = get<HTMLFormElement>('form');
  const name = get<HTMLInputElement>('name');
  const days = get<HTMLInputElement>('days');
  const choices = [...form.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  const confirm = get<HTMLDialogElement>('confirm');
  const result = get<HTMLDialogElement>('result');
  const secret = get('secret');
  const display = oneTimeDisplay(result, secret);
  get('endpoint').textContent = new URL('/mcp', location.origin).href;

  let records: KeyList | undefined;
  let busy = false;
  let revision = 0;
  let copyVersion = 0;
  let pending: { action: Action; key: PublicKey } | undefined;

  function label(id: string, key?: Message, error = false) {
    const el = get(id);
    if (key) el.dataset.keys = key;
    else delete el.dataset.keys;
    el.textContent = key ? msg(key) : '';
    el.toggleAttribute('data-error', error);
  }

  function translate() {
    root.querySelectorAll<HTMLElement>('[data-keys]').forEach(el => {
      el.textContent = msg(el.dataset.keys as Message);
    });
    draw();
  }

  function draw() {
    const list = get('list');
    const audit = get('audit');
    list.replaceChildren();
    audit.replaceChildren();
    if (!records) return;
    const format = new Intl.DateTimeFormat(lang() === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
    const date = (at: number) => format.format(at);
    if (!records.keys.length) list.append(node('p', msg('empty')));
    for (const key of records.keys) {
      const state = key.revokedAt !== null ? 'revoked' : key.expiresAt <= Date.now() ? 'expired' : 'active';
      const row = node('article', '', 'key-row');
      const info = node('div', '', 'key-info');
      const line = node('div', '', 'key-line');
      line.append(node('strong', key.name), node('span', msg(state), state === 'active' ? 'live-badge' : 'idle-badge'),
        node('span', key.id, 'key-id'));
      const meta = node('div', '', 'key-line key-meta');
      meta.append(node('span', msg('created') + ': ' + date(key.createdAt)),
        node('span', msg('expires') + ': ' + date(key.expiresAt)),
        node('span', msg('used') + ': ' + (key.lastUsedAt === null ? msg('never') : date(key.lastUsedAt))));
      if (key.revokedAt !== null) meta.append(node('span', msg('revoked') + ': ' + date(key.revokedAt)));
      info.append(line, ...key.scopes.map(scope => node('code', scope)), meta);
      row.append(info);
      if (state === 'active') {
        const actions = node('div', '', 'key-actions');
        for (const action of ['rotate', 'revoke'] as const) {
          const trigger = node('button', msg(action), action === 'rotate' ? 'tonal' : 'ghost');
          trigger.type = 'button';
          trigger.dataset.action = action;
          trigger.setAttribute('aria-label', msg(action) + ': ' + key.name);
          trigger.disabled = busy;
          trigger.onclick = () => ask(action, key);
          actions.append(trigger);
        }
        row.append(actions);
      }
      list.append(row);
    }
    if (!records.audit.length) audit.append(node('p', msg('quiet')));
    const names = new Map(records.keys.map(key => [key.id, key.name]));
    for (const event of records.audit) {
      const row = node('div', '', 'key-row');
      row.append(node('time', date(event.at)), node('strong', names.get(event.keyId)), node('span', event.keyId, 'key-id'),
        node('code', activityLabel(event.action, lang())),
        node('span', activityLabel(event.result, lang()), event.result === 'ok' ? 'live-badge' : 'warn-badge'));
      if (event.roomId) row.append(node('span', msg('room') + ': ' + event.roomId));
      audit.append(row);
    }
  }

  async function refresh() {
    if (busy || root.hidden || confirm.open) return;
    const ticket = ++revision;
    button('refresh').disabled = true;
    label('load', 'loading');
    try {
      const data = await listKeys();
      if (ticket !== revision) return;
      records = data;
      draw();
      label('load');
    } catch (reason) {
      if (ticket !== revision) return;
      if (reason === 'unauthorized') clearSecret();
      records = undefined;
      draw();
      label('load', problem(reason, 'failed'), true);
    } finally {
      if (ticket === revision) button('refresh').disabled = false;
    }
  }

  const controls = { 'invalid-name': [name], 'invalid-expiry': [days], 'invalid-scopes': choices };
  function mark(code: Invalid, invalid: boolean) {
    const inputs = controls[code];
    const id = code === 'invalid-name' ? 'name-error' : code === 'invalid-expiry' ? 'days-error' : 'scopes-error';
    label(id, invalid ? code : undefined);
    for (const input of inputs) {
      input.setAttribute('aria-invalid', String(invalid));
      input.setAttribute('aria-describedby', input.id + '-hint' + (invalid ? ' key-' + id : ''));
    }
    if (invalid) inputs[0].focus();
  }
  function edit(open: boolean) {
    form.hidden = !open;
    button('create').setAttribute('aria-expanded', String(open));
    button('create').hidden = open;
    if (!open) {
      form.reset();
      for (const code of Object.keys(controls) as Invalid[]) mark(code, false);
    }
    label('notice');
    if (!root.hidden) (open ? name : button('create')).focus();
  }
  for (const code of Object.keys(controls) as Invalid[]) {
    for (const input of controls[code]) input.oninput = () => mark(code, false);
  }

  function ask(action: Action, key: PublicKey) {
    if (busy || root.hidden || confirm.open || result.open) return;
    pending = { action, key };
    label('question', action === 'rotate' ? 'rotateTitle' : 'revokeTitle');
    label('warning', action === 'rotate' ? 'rotateInfo' : 'revokeInfo');
    get('target').textContent = key.name + ' · ' + key.id;
    label('accept', action);
    label('feedback');
    confirm.showModal();
  }
  function closeConfirm() {
    pending = undefined;
    get('target').textContent = '';
    confirm.close();
  }
  function lock(value: boolean) {
    busy = value;
    root.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button:not(#key-result button)').forEach(el => {
      el.disabled = value;
    });
  }

  async function write(run: () => Promise<string | void>) {
    if (busy || root.hidden || result.open || document.hidden) return;
    const ticket = ++revision; // Invalidate any GET started before this write.
    const reveal = display.begin();
    const fromForm = !confirm.open;
    const feedback = fromForm ? 'notice' : 'feedback';
    lock(true);
    label('load');
    label(feedback, 'working');
    try {
      const value = await run();
      if (ticket !== revision) return;
      lock(false);
      if (fromForm) edit(false);
      else {
        closeConfirm();
        get('title').focus();
      }
      records = undefined;
      draw();
      label('notice');
      if (typeof value === 'string') {
        label('copied');
        if (document.hidden || !reveal(value)) label('notice', 'lost', true);
      } else label('notice', 'success');
      void refresh();
    } catch (reason) {
      if (ticket !== revision) return;
      lock(false);
      const code = problem(reason, 'uncertain');
      if (fromForm && (code === 'invalid-name' || code === 'invalid-scopes' || code === 'invalid-expiry')) {
        label(feedback);
        mark(code, true);
      } else {
        label(feedback, code, true);
        if (!fromForm) button('back').focus();
      }
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (busy || form.hidden || confirm.open) return;
    const draft = keyDraft(name.value, choices.filter(el => el.checked).map(el => el.value), days.value);
    label('notice');
    if (typeof draft === 'string') return mark(draft, true);
    void write(() => createKey(draft));
  };
  button('create').onclick = () => edit(true);
  button('cancel').onclick = () => edit(false);
  button('refresh').onclick = () => { label('notice'); void refresh(); };
  button('back').onclick = closeConfirm;
  confirm.oncancel = event => {
    event.preventDefault();
    if (!busy) closeConfirm();
  };
  button('accept').onclick = () => {
    if (!pending || !confirm.open) return;
    const { action, key } = pending;
    void write(() => action === 'rotate' ? rotateKey(key.id) : revokeKey(key.id));
  };

  function clearSecret() {
    ++copyVersion;
    display.clear();
    label('copied');
  }
  button('copy').onclick = async () => {
    if (!result.open || !secret.textContent) return;
    const ticket = ++copyVersion;
    try {
      await navigator.clipboard.writeText(secret.textContent);
      if (ticket === copyVersion) label('copied', 'copied');
    } catch {
      if (ticket === copyVersion) label('copied', 'manual', true);
    }
  };
  button('done').onclick = clearSecret;
  result.oncancel = event => { event.preventDefault(); clearSecret(); };
  result.onclose = () => { if (!result.open && secret.textContent) clearSecret(); };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (result.open) label('notice', 'lost', true);
    clearSecret();
  });
  window.addEventListener('pagehide', clearSecret);
  document.getElementById('dash-logout')!.addEventListener('click', clearSecret);
  document.addEventListener('openroom:lang', translate);
  translate();

  return {
    show() {
      if (!root.hidden) return;
      root.hidden = false;
      void refresh();
    },
    hide() {
      root.hidden = true;
      ++revision;
      clearSecret();
      closeConfirm();
      lock(false);
      edit(false);
      label('load');
      records = undefined;
      draw();
    },
  };
}
