// RP-56a: the admin form for the organisation's name and logo.
import { t } from './i18n';
import { applyBranding } from './branding';
import { logoUrl, readBranding, type BrandingView } from './branding-model';

const ALLOWED = ['image/png', 'image/jpeg', 'image/webp'];

export function initBrandingAdmin() {
  const found = document.getElementById('branding');
  if (!found) return;
  const section = found;
  const name = document.getElementById('brand-name') as HTMLInputElement | null;
  const save = document.getElementById('brand-save') as HTMLButtonElement | null;
  const file = document.getElementById('brand-logo-file') as HTMLInputElement | null;
  const upload = document.getElementById('brand-logo-upload') as HTMLButtonElement | null;
  const remove = document.getElementById('brand-logo-remove') as HTMLButtonElement | null;
  const reset = document.getElementById('brand-reset') as HTMLButtonElement | null;
  const preview = document.getElementById('brand-logo-preview') as HTMLImageElement | null;
  const accent = document.getElementById('brand-accent') as HTMLInputElement | null;
  const saveAccent = document.getElementById('brand-save-accent') as HTMLButtonElement | null;
  const resetAccent = document.getElementById('brand-reset-accent') as HTMLButtonElement | null;
  const status = document.getElementById('brand-status')!;
  if (!name || !save || !file || !upload || !remove || !reset || !preview || !accent || !saveAccent || !resetAccent) return;
  const nameEl: HTMLInputElement = name;
  const saveEl: HTMLButtonElement = save;
  const fileEl: HTMLInputElement = file;
  const uploadEl: HTMLButtonElement = upload;
  const removeEl: HTMLButtonElement = remove;
  const resetEl: HTMLButtonElement = reset;
  const previewEl: HTMLImageElement = preview;
  const accentEl: HTMLInputElement = accent;
  const saveAccentEl: HTMLButtonElement = saveAccent;
  const resetAccentEl: HTMLButtonElement = resetAccent;
  let current: BrandingView | null = null;
  let busy = false;

  function sync() {
    const ready = !!current && !busy;
    saveEl.disabled = !ready;
    uploadEl.disabled = !ready || !fileEl.files?.length;
    removeEl.disabled = !ready || !current?.hasLogo;
    resetEl.disabled = !ready;
    saveAccentEl.disabled = !ready;
    resetAccentEl.disabled = !ready || !current?.accent;
  }

  function render(view: BrandingView | null) {
    current = view;
    if (!view) {
      status.textContent = t('brand.unreadable');
      sync();
      return;
    }
    if (document.activeElement !== nameEl) nameEl.value = view.name === 'OpenRoom' ? '' : view.name;
    nameEl.placeholder = 'OpenRoom';
    const url = logoUrl(view.hasLogo ? view.logoVersion : null);
    if (url) previewEl.src = url; else previewEl.removeAttribute('src');
    previewEl.hidden = !url;
    if (!accentEl.dataset.touched) accentEl.value = view.accent?.accent ?? '#2b45e3';
    applyBranding(view);
    sync();
  }

  async function refresh() {
    try {
      const response = await fetch('/api/admin/branding', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      render(response.ok ? readBranding(await response.json().catch(() => null)) : null);
    } catch { render(null); }
  }

  async function send(path: string, init: RequestInit, done: string) {
    if (busy) return;
    busy = true;
    sync();
    try {
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'X-OpenRoom': '1', ...(init.headers ?? {}) } });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) {
        if (done === 'brand.resetAccentDone' || done === 'brand.resetDone' || done === 'brand.savedAccent') {
          delete accentEl.dataset.touched;
        }
        render(readBranding(data));
        status.textContent = t(done);
      } else {
        const error = data?.error;
        status.textContent = t(error === 'stale' ? 'brand.stale' : error === 'too-big' ? 'brand.tooBig' : error === 'invalid-image' ? 'brand.badImage' : error === 'contrast' ? 'brand.contrast' : 'brand.failed');
      }
    } catch { status.textContent = t('brand.failed'); }
    busy = false;
    sync();
  }

  saveEl.addEventListener('click', () => {
    if (!current) return;
    const value = nameEl.value.trim();
    if (value && Array.from(value).length > 60) { status.textContent = t('brand.failed'); return; }
    void send('/api/admin/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: value || 'OpenRoom', revision: current.revision }) }, 'brand.savedName');
  });
  fileEl.addEventListener('change', sync);
  uploadEl.addEventListener('click', () => {
    const chosen = fileEl.files?.[0];
    if (!current || !chosen) return;
    if (!ALLOWED.includes(chosen.type)) { status.textContent = t('brand.badImage'); return; }
    if (chosen.size > 256 * 1024) { status.textContent = t('brand.tooBig'); return; }
    void send(`/api/admin/branding/logo?revision=${encodeURIComponent(current.revision)}`, {
      method: 'POST', headers: { 'Content-Type': chosen.type }, body: chosen,
    }, 'brand.savedLogo');
  });
  removeEl.addEventListener('click', () => void send('/api/admin/branding/logo', { method: 'DELETE' }, 'brand.removedLogo'));
  accentEl.addEventListener('input', () => { accentEl.dataset.touched = '1'; });
  saveAccentEl.addEventListener('click', () => {
    if (!current) return;
    const value = accentEl.value.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(value)) { status.textContent = t('brand.failed'); return; }
    void send('/api/admin/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accent: value, revision: current.revision }) }, 'brand.savedAccent');
  });
  resetAccentEl.addEventListener('click', () => {
    if (!current) return;
    void send('/api/admin/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accent: null, revision: current.revision }) }, 'brand.resetAccentDone');
  });
  resetEl.addEventListener('click', () => {
    if (!current) return;
    void send('/api/admin/branding', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true, revision: current.revision }) }, 'brand.resetDone');
  });

  // The form exists on the signed-out page too. Fetch private settings only
  // when the dashboard is authorized, not when the login screen is mounted.
  sync();
  return { show() {
    section.hidden = false;
    if (!current && !busy) void refresh();
  } };
}
