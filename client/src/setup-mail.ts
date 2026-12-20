import { fieldFeedback } from './fieldFeedback';
import { initI18n, t } from './i18n';
import './style.css';

const form = document.querySelector<HTMLFormElement>('#mail-form')!;
const token = document.querySelector<HTMLInputElement>('#mail-token')!;
const key = document.querySelector<HTMLInputElement>('#mail-key')!;
const submit = form.querySelector('button')!;
const result = document.querySelector<HTMLElement>('#mail-result')!;
let state = 'mail.checking';

function report(next: string) {
  state = next;
  result.textContent = state ? t(state) : '';
}

async function request(body?: URLSearchParams) {
  if (location.protocol !== 'https:' || window.top !== window) return 403;
  try {
    const response = await fetch('/api/setup-mail', {
      method: body ? 'POST' : 'GET', body, headers: { 'X-OpenRoom': '1' },
      mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok && (await response.json()).ok !== true) return 503;
    return response.status;
  } catch { return 503; }
}

async function check() {
  form.hidden = true;
  report('mail.checking');
  const status = await request();
  form.hidden = status !== 200;
  report(status === 200 ? '' : status === 410 ? 'mail.closed' : 'mail.unavailable');
}

const tokenField = fieldFeedback('mail-token', value => /^[a-f0-9]{64}$/.test(value) ? '' : 'field.token');
const keyField = fieldFeedback('mail-key', value => /^re_[A-Za-z0-9_-]{18,150}$/.test(value) ? '' : 'mail.invalid');
initI18n();
document.addEventListener('openroom:lang', () => report(state));
window.addEventListener('pagehide', () => { form.reset(); form.hidden = true; });
window.addEventListener('pageshow', e => { if (e.persisted) void check(); });
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (submit.disabled || form.hidden) return;
  report('');
  const invalid = [tokenField, keyField].filter(field => !field.check());
  if (invalid.length) { invalid[0].input.focus(); return; }
  submit.disabled = true;
  const body = new URLSearchParams({ token: token.value.trim(), key: key.value.trim() });
  form.reset();
  report('mail.testing');
  const status = await request(body);
  submit.disabled = false;
  form.hidden = status === 200 || status === 410;
  const messages: Record<number, string> = {
    200: 'mail.saved', 410: 'mail.closed', 400: 'mail.invalid', 403: 'mail.denied',
    409: 'mail.busy', 422: 'mail.failed',
  };
  if (status === 400 || status === 422 || status === 403) {
    report('');
    (status === 403 ? tokenField : keyField).show(messages[status]);
  } else report(messages[status] ?? 'mail.unavailable');
  if (!form.hidden) token.focus();
});
void check();
