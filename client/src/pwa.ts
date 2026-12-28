// RP-57: register the shell service worker. Only the home page calls this, so
// a room or invite link never starts the worker; and the worker itself keeps
// only static shell files. Registration needs a secure context (https or
// localhost); elsewhere it does nothing.
export function registerPwa(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!secure) return;
  const start = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* install is optional */ });
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
