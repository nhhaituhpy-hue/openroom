import type { Captcha } from './captcha';
import type { Lang } from './i18n';

// Turnstile requires a real HTTP(S) document, including in its nested frame.
// It is an opt-in third-party script, not an isolation boundary. Use a clean
// URL without credentials, pass only public widget options and unload on exit.
export function showTurnstile(mount: HTMLElement, request: Extract<Captcha, { provider: 'turnstile' }>,
  signal: AbortSignal, locale: () => [Lang, string]): Promise<string> {
  return new Promise((resolve, reject) => {
    // Do not expose an invitation, fragment or room ID through the top-level URL.
    if (location.search || location.hash) history.replaceState(null, '', location.pathname);
    const frame = document.createElement('iframe');
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('credentialless', '');
    const render = () => {
      const [language, title] = locale();
      frame.title = title;
      frame.src = '/verify-guest.html';
      frame.onload = () => frame.contentWindow?.postMessage({
        type: 'openroom:render', language, sitekey: request.siteKey, cData: request.cData,
      }, location.origin);
    };
    document.addEventListener('openroom:lang', render, { signal });
    window.addEventListener('message', event => {
      if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== location.origin
        || event.data?.type !== 'openroom:turnstile') return;
      const { token, error } = event.data;
      if (typeof token === 'string' && token && token.length <= 2048) resolve(token);
      else reject(error === 'captcha-expired' ? error : 'captcha-unavailable');
    }, { signal });
    signal.addEventListener('abort', () => { frame.remove(); reject(signal.reason); }, { once: true });
    render();
    mount.replaceChildren(frame);
  });
}
