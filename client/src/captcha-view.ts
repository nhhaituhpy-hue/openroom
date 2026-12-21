import { lang, t } from './i18n';
import { captchaLimit, type Captcha } from './captcha';
import { showTurnstile } from './captcha-turnstile';
import './captcha.css';

async function showAltcha(mount: HTMLElement, data: Extract<Captcha, { provider: 'altcha' }>, signal: AbortSignal) {
  // The official default bundle contains local SHA/PBKDF2 workers and styles.
  await Promise.all([import('altcha'), import('altcha/i18n/vi')]);
  signal.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const widget = document.createElement('altcha-widget');
    widget.setAttribute('configuration', JSON.stringify({
      challenge: data.challenge, type: 'native', language: lang(), workers: 2,
      hideFooter: true, hideLogo: true, humanInteractionSignature: false,
    }));
    widget.addEventListener('verified', event => resolve((event as CustomEvent).detail?.payload), { signal });
    widget.addEventListener('statechange', event => {
      const state = (event as CustomEvent).detail?.state;
      if (state === 'error') reject('captcha-failed');
      if (state === 'expired') reject('captcha-expired');
    }, { signal });
    document.addEventListener('openroom:lang', () => { widget.language = lang(); }, { signal });
    signal.addEventListener('abort', () => {
      widget.reset?.(); // abort the worker before detaching the element
      widget.remove();
      reject(signal.reason);
    }, { once: true });
    mount.replaceChildren(widget);
  });
}

export async function solveCaptcha(request: Captcha, signal: AbortSignal, cancel: () => void): Promise<string> {
  const panel = document.getElementById('captcha-panel')!;
  const heading = document.getElementById('captcha-heading')!;
  const mount = document.getElementById('captcha-widget')!;
  const hint = document.getElementById('captcha-hint')!;
  const time = document.getElementById('captcha-time')!;
  const tabs = document.querySelectorAll<HTMLButtonElement>('#tab-guest, #tab-host');
  const deadline = Date.now() + captchaLimit;
  const tick = () => { time.textContent = t('captcha.time', { n: String(Math.max(0, Math.ceil((deadline - Date.now()) / 1000))) }); };
  const timer = setInterval(tick, 1000);
  const describe = (key: string) => { hint.dataset.i18n = key; hint.textContent = t(key); };
  const provider = new AbortController();
  signal.addEventListener('abort', () => {
    clearInterval(timer);
    provider.abort();
    panel.hidden = true;
    tabs.forEach(tab => { tab.disabled = false; });
    mount.replaceChildren();
  }, { once: true });
  document.addEventListener('openroom:lang', tick, { signal });
  document.getElementById('captcha-cancel')!.addEventListener('click', cancel, { signal });
  window.addEventListener('pagehide', cancel, { signal });
  tabs.forEach(tab => { tab.disabled = true; });
  describe(`captcha.${request.provider}`);
  tick();
  panel.hidden = false;
  heading.focus();
  const token = request.provider === 'altcha'
    ? await showAltcha(mount, request, provider.signal)
    : await showTurnstile(mount, request, provider.signal, () => [lang(), t('captcha.title')]);
  signal.throwIfAborted();
  describe('captcha.checking');
  if (mount.contains(document.activeElement)) heading.focus();
  provider.abort();
  return token;
}
