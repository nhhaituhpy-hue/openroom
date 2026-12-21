// Not a credential. Reuse within the tab (including reconnects), never across browser sessions.
let memorySession: string | undefined;
export function guestSession(): string {
  const key = 'openroom:guest-session';
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    const saved = sessionStorage.getItem(key);
    if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
    const id = randomId();
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return memorySession ??= randomId();
  }
}
