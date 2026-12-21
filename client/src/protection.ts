import { lang } from './i18n';
import { counters, protectionDraft, protectionSession, type Field, type Issues, type Settings, type Stats } from './protection-model';
import { messages, template, type Message } from './protection-view';
import './protection.css';

export function initProtection(root: HTMLElement, api: Parameters<typeof protectionSession>[0], expired: () => void) {
  root.innerHTML = template;
  const session = protectionSession(api);
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#protection-${id}`)!;
  const input = (name: Field) => get<HTMLInputElement>(name);
  const form = get<HTMLFormElement>('form');
  const editor = get<HTMLDetailsElement>('editor');
  const refresh = get<HTMLButtonElement>('refresh');
  const reload = get<HTMLButtonElement>('reload');
  const save = get<HTMLButtonElement>('save');
  const fields: Field[] = ['enabled', 'burst', 'roomLimit', 'retrySeconds', 'mode', 'provider', 'siteKey', 'secret', 'clearSecret'];
  let saved: Settings | undefined;
  let stats: Stats | undefined;
  let issues: Issues = {};
  let busy = false;

  function label(id: string, key?: Message) {
    const el = get(id);
    if (key) el.dataset.protection = key;
    else delete el.dataset.protection;
    el.textContent = key ? messages[lang()][key] : '';
  }

  function describe() {
    if (!saved || !stats) return;
    const text = messages[lang()];
    const mode = saved.mode === 'off' ? text.disabled : text[saved.mode];
    const provider = saved.provider === 'altcha' ? 'ALTCHA' : 'Turnstile';
    get('summary').textContent = `${saved.enabled ? text.on : text.off} · CAPTCHA: ${mode} (${provider})`;
    const format = new Intl.NumberFormat(lang());
    for (const key of counters) get(key).textContent = format.format(stats[key]);
  }

  function translate() {
    root.querySelectorAll<HTMLElement>('[data-protection]').forEach(el => {
      el.textContent = messages[lang()][el.dataset.protection as Message];
    });
    describe();
  }

  function showIssues(next: Issues, focus = false) {
    issues = next;
    for (const name of fields) {
      const el = input(name);
      const problem = issues[name];
      label(`${name}-error`, problem ? `${problem}Error` : undefined);
      el.setAttribute('aria-invalid', String(!!problem));
      el.setAttribute('aria-describedby', `${el.id}-example` + (problem ? ` ${el.dataset.error}` : ''));
    }
    const first = fields.find(name => issues[name]);
    if (focus && first) input(first).focus();
  }

  function providerFields() {
    const turnstile = input('provider').value === 'turnstile';
    get('turnstile').hidden = !turnstile;
    input('siteKey').required = turnstile;
    input('secret').required = turnstile && !saved?.hasSecret;
    if (!turnstile) input('secret').value = '';
    if (turnstile) input('clearSecret').checked = false;
    get('clearSecret-field').hidden = turnstile || !saved?.hasSecret;
    label('key-status', saved?.hasSecret ? 'stored' : 'missing');
  }

  function populate(settings: Settings) {
    saved = settings;
    for (const key of ['burst', 'roomLimit', 'retrySeconds', 'mode', 'provider', 'siteKey'] as const) {
      input(key).value = String(settings[key]);
    }
    input('enabled').checked = settings.enabled;
    input('clearSecret').checked = false;
    input('secret').value = '';
    providerFields();
    showIssues({});
    reload.hidden = true;
    editor.hidden = false;
  }

  function draft(settings: Settings) {
    return protectionDraft(settings, {
      enabled: input('enabled').checked, burst: input('burst').value, roomLimit: input('roomLimit').value,
      retrySeconds: input('retrySeconds').value, mode: input('mode').value, provider: input('provider').value,
      siteKey: input('siteKey').value, secret: input('secret').value, clearSecret: input('clearSecret').checked,
    });
  }

  function lock(action?: 'save' | 'reload' | 'refresh') {
    busy = refresh.disabled = reload.disabled = !!action;
    save.disabled = busy || !reload.hidden;
    get<HTMLFieldSetElement>('limits').disabled = get<HTMLFieldSetElement>('captcha').disabled =
      action === 'save' || action === 'reload';
  }

  async function request(action: 'save' | 'reload' | 'refresh') {
    if (busy || root.hidden) return;
    const writing = action === 'save';
    const reading = action === 'refresh';
    const edit = writing && saved ? draft(saved) : undefined;
    if (writing && (!edit || !reload.hidden)) return;
    if (edit && 'issues' in edit) {
      label('status', 'invalid');
      showIssues(edit.issues, true);
      return;
    }
    lock(action);
    label(reading ? 'activity' : 'status', writing ? 'saving' : 'loading');
    const result = await (edit ? session.save(edit.body) : session.load(!reading));
    if (!result) return; // Cleared by logout or a view change.
    if (result.error === 'unauthorized') return expired();
    const { settings, error, field } = result;
    if (settings) populate(settings);
    if (result.stats) {
      stats = result.stats;
      get('counters').hidden = false;
      describe();
    }
    if (error === 'stale-protection' || (writing && error === 'unconfirmed')) {
      reload.hidden = false;
      const reason = error === 'stale-protection' ? 'stale' : 'unconfirmed';
      label('status', reason);
      label('activity', reading ? reason : undefined);
    } else if (error) {
      label(reading ? 'activity' : 'status', error === 'storage' ? 'storage' : writing ? 'invalid' : 'unavailable');
    } else if (reading && !settings) {
      label('activity', 'updated');
    } else {
      label('activity');
      label('status', writing ? 'saved' : undefined);
    }
    lock();
    if (writing && error === 'invalid-protection' && field && fields.includes(field)) {
      showIssues({ [field]: field }, true);
    } else if (!reading && editor.open) {
      (reload.hidden ? save : reload).focus();
    }
  }

  form.oninput = event => {
    if (!saved) return;
    const changed = fields.find(name => input(name) === event.target);
    if (changed === 'provider') providerFields();
    if (reload.hidden) label('status');
    if (changed && Object.keys(issues).length) {
      const check = draft(saved);
      const remaining = { ...issues };
      const affected: Field[] = [changed];
      if (changed === 'burst') affected.push('roomLimit');
      if (changed === 'provider') affected.push('siteKey', 'secret', 'clearSecret');
      for (const name of affected) {
        if (!issues[name]) continue;
        if ('issues' in check && check.issues[name]) remaining[name] = check.issues[name];
        else delete remaining[name];
      }
      showIssues(remaining);
    }
  };
  form.onsubmit = event => { event.preventDefault(); void request('save'); };
  refresh.onclick = () => void request('refresh');
  reload.onclick = () => void request('reload');
  document.addEventListener('openroom:lang', translate);
  document.getElementById('dash-logout')?.addEventListener('click', () => { input('secret').value = ''; });
  translate();

  function clear() {
    session.clear();
    root.hidden = editor.hidden = get('counters').hidden = reload.hidden = true;
    editor.open = false;
    saved = stats = undefined;
    form.reset();
    input('secret').value = '';
    showIssues({});
    for (const key of [...counters, 'summary', 'activity', 'status', 'key-status']) label(key);
    lock();
  }

  return { clear, show() { root.hidden = false; return request('refresh'); } };
}
