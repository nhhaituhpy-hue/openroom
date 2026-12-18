import { api } from './api';
import { t, initI18n } from './i18n';
import './style.css';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

let adminToken = localStorage.getItem('openroom:admin-token') || '';
let lastCfg: any = null;
let lastStats: any = null;
let lastRooms: RoomRecord[] = [];
let setupStep = 1;

function showError(id: string, msg: string, isError = true): void {
  const el = $(id);
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
  el.classList.toggle('error', isError);
}

function show(view: string): void {
  for (const v of ['setup-view', 'login-view', 'dash-view']) {
    $<HTMLElement>(`#${v}`).classList.toggle('hidden', v !== view);
  }
}

// ---- setup wizard ---------------------------------------------------------

function updateWizard(): void {
  document.querySelectorAll('.wizard-panel').forEach((el) => {
    (el as HTMLElement).classList.toggle('hidden', Number((el as HTMLElement).dataset.panel) !== setupStep);
  });
  document.querySelectorAll('.wstep').forEach((el) => {
    const n = Number((el as HTMLElement).dataset.wstep);
    el.classList.toggle('active', n === setupStep);
    el.classList.toggle('done', n < setupStep);
  });
  showError('#setup-error', '');
}

function wizardNext(): void {
  if (setupStep === 2) {
    const email = $<HTMLInputElement>('#setup-email').value.trim().toLowerCase();
    const domains = $<HTMLInputElement>('#setup-domains').value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!email) return showError('#setup-error', t('admin.err.missing.email'));
    if (domains.length === 0) return showError('#setup-error', t('admin.err.missing.domains'));
  }
  if (setupStep < 4) {
    setupStep++;
    updateWizard();
  }
}

function wizardBack(): void {
  if (setupStep > 1) {
    setupStep--;
    updateWizard();
  }
}

// ---- init -----------------------------------------------------------------

async function init(): Promise<void> {
  initI18n();
  document.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', wizardNext));
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', wizardBack));
  updateWizard();
  try {
    const status = await api<{ configured?: boolean }>('/api/admin/status');
    if (!status.configured) return show('setup-view');
    show('login-view');
    if (adminToken) {
      const me = await api<{ role?: string }>('/api/auth/me', { token: adminToken });
      if (me.role === 'admin') return await loadDashboard();
      adminToken = '';
    }
  } catch {
    show('setup-view');
  }
}

async function setupSubmit(): Promise<void> {
  const email = $<HTMLInputElement>('#setup-email').value.trim().toLowerCase();
  const domains = $<HTMLInputElement>('#setup-domains').value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const resendApiKey = $<HTMLInputElement>('#setup-resend').value.trim();
  const fromEmail = $<HTMLInputElement>('#setup-from').value.trim();

  if (!email) return showError('#setup-error', t('admin.err.missing.email'));
  if (domains.length === 0) return showError('#setup-error', t('admin.err.missing.domains'));

  showError('#setup-error', t('admin.err.saving'), false);
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/setup', {
      method: 'POST',
      body: { adminEmail: email, allowedDomains: domains, resendApiKey, fromEmail },
    });
    if (r.error) return showError('#setup-error', t('api.fallback', { code: r.error }));
    showError('#setup-error', '');
    show('login-view');
    $<HTMLInputElement>('#login-email').value = email;
  } catch {
    showError('#setup-error', t('admin.err.unreachable'));
  }
}

async function loginSend(): Promise<void> {
  const email = $<HTMLInputElement>('#login-email').value.trim().toLowerCase();
  if (!email) return showError('#login-error', t('admin.err.missing.email'));
  showError('#login-error', t('admin.err.sending'), false);
  try {
    const r = await api<{ error?: string }>('/api/auth/request-otp', { method: 'POST', body: { email } });
    if (r.error) return showError('#login-error', t('api.fallback', { code: r.error }));
    $<HTMLElement>('#login-otp-row').classList.remove('hidden');
    $<HTMLButtonElement>('#login-send').classList.add('hidden');
    $<HTMLButtonElement>('#login-verify').classList.remove('hidden');
    showError('#login-error', '');
    $<HTMLInputElement>('#login-otp').focus();
  } catch {
    showError('#login-error', t('admin.err.unreachable'));
  }
}

async function loginVerify(): Promise<void> {
  const email = $<HTMLInputElement>('#login-email').value.trim().toLowerCase();
  const code = $<HTMLInputElement>('#login-otp').value.trim();
  if (!code) return showError('#login-error', t('enter.otp'));
  showError('#login-error', t('admin.err.verifying'), false);
  try {
    const r = await api<{ token?: string; role?: string; error?: string }>('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, code },
    });
    if (r.error || !r.token) return showError('#login-error', t('api.fallback', { code: r.error ?? 'unknown' }));
    if (r.role !== 'admin') return showError('#login-error', t('admin.err.not.admin'));
    adminToken = r.token;
    localStorage.setItem('openroom:admin-token', adminToken);
    await loadDashboard();
  } catch {
    showError('#login-error', t('admin.err.unreachable'));
  }
}

// ---- dashboard ------------------------------------------------------------

interface RoomRecord {
  roomId: string;
  inviteCode: string;
  hostEmail: string;
  name: string;
  createdAt: number;
  inviteUrl?: string;
  peers?: number;
}

async function loadDashboard(): Promise<void> {
  show('dash-view');
  try {
    const [cfg, stats, roomsRes] = await Promise.all([
      api<any>('/api/admin/config', { token: adminToken }),
      api<any>('/api/admin/stats', { token: adminToken }),
      api<{ rooms?: RoomRecord[] }>('/api/rooms', { token: adminToken }),
    ]);
    lastCfg = cfg;
    lastStats = stats;
    lastRooms = roomsRes.rooms ?? [];
    renderDashboard();
  } catch {
    adminToken = '';
    localStorage.removeItem('openroom:admin-token');
    show('login-view');
  }
}

function renderDashboard(): void {
  const cfg = lastCfg ?? {};
  const st = lastStats ?? {};

  $<HTMLElement>('#stat-rooms').textContent = String(st.totalRooms ?? '—');
  $<HTMLElement>('#stat-live').textContent = String(st.liveRooms ?? '—');
  $<HTMLElement>('#stat-peers').textContent = String(st.livePeers ?? '—');
  $<HTMLElement>('#stat-email').textContent = cfg.resendConfigured ? '✓' : '—';

  $<HTMLDivElement>('#dash-config').innerHTML = `
    <div class="config-row"><span class="k">${t('admin.cfg.email')}</span><span>${esc(cfg.email ?? '')}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.domains')}</span><span>${esc((cfg.allowedDomains ?? []).join(', '))}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.from')}</span><span>${esc(cfg.fromEmail ?? '')}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.resend')}</span><span>${cfg.resendConfigured ? t('admin.cfg.resend.on') : t('admin.cfg.resend.off')}</span></div>
  `;
  renderRooms(lastRooms);
}

function renderRooms(rooms: RoomRecord[]): void {
  const el = $<HTMLDivElement>('#dash-rooms');
  if (rooms.length === 0) {
    el.innerHTML = `<div class="empty-hint">${t('admin.empty')}</div>`;
    return;
  }
  el.innerHTML = rooms
    .map((r) => {
      const peers = r.peers ?? 0;
      const status =
        peers > 0
          ? `<span class="live-badge">${t('admin.room.live', { n: String(peers) })}</span>`
          : `<span class="idle-badge">${t('admin.room.empty')}</span>`;
      return `
      <div class="room-row">
        <span class="r-name">${esc(r.name)}</span>
        <span class="r-code">${esc(r.inviteCode)}</span>
        <span class="r-host">${esc(r.hostEmail)}</span>
        ${status}
        <span class="muted">${new Date(r.createdAt).toLocaleString()}</span>
        <button data-copy="${esc(r.inviteCode)}">${t('admin.copy')}</button>
        <button class="close" data-close="${esc(r.roomId)}">${t('admin.close')}</button>
      </div>`;
    })
    .join('');
  el.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      const code = (b as HTMLElement).dataset.copy!;
      void navigator.clipboard?.writeText(`${location.origin}/?invite=${code}`);
    }),
  );
  el.querySelectorAll('[data-close]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(t('admin.close.confirm'))) return;
      await api(`/api/rooms/${(b as HTMLElement).dataset.close}`, { method: 'DELETE', token: adminToken });
      await loadDashboard();
    }),
  );
}

// ---- config editing -------------------------------------------------------

function configEdit(): void {
  const cfg = lastCfg ?? {};
  $<HTMLInputElement>('#cfg-domains').value = (cfg.allowedDomains ?? []).join(', ');
  $<HTMLInputElement>('#cfg-from').value = cfg.fromEmail ?? '';
  $<HTMLInputElement>('#cfg-resend').value = '';
  $<HTMLElement>('#config-edit-form').classList.remove('hidden');
  $<HTMLButtonElement>('#config-edit').classList.add('hidden');
  $<HTMLElement>('#config-status').textContent = '';
}

async function configSave(): Promise<void> {
  const status = $<HTMLElement>('#config-status');
  const domains = $<HTMLInputElement>('#cfg-domains').value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const fromEmail = $<HTMLInputElement>('#cfg-from').value.trim();
  const resendApiKey = $<HTMLInputElement>('#cfg-resend').value.trim();
  if (domains.length === 0) {
    status.textContent = t('admin.err.missing.domains');
    return;
  }
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/config', {
      method: 'PUT',
      token: adminToken,
      body: { allowedDomains: domains, fromEmail, resendApiKey: resendApiKey || undefined },
    });
    if (r.error) {
      status.textContent = t('api.fallback', { code: r.error });
      return;
    }
    status.textContent = t('admin.config.saved');
    $<HTMLElement>('#config-edit-form').classList.add('hidden');
    $<HTMLButtonElement>('#config-edit').classList.remove('hidden');
    await loadDashboard();
  } catch {
    status.textContent = t('admin.config.failed');
  }
}

function configCancel(): void {
  $<HTMLElement>('#config-edit-form').classList.add('hidden');
  $<HTMLButtonElement>('#config-edit').classList.remove('hidden');
}

async function testEmail(): Promise<void> {
  const status = $<HTMLElement>('#test-email-status');
  status.textContent = t('admin.test.sending');
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/test-email', { method: 'POST', token: adminToken });
    status.textContent = r.error ? t('admin.test.failed') : t('admin.test.sent');
  } catch {
    status.textContent = t('admin.test.failed');
  }
}

// ---- bindings -------------------------------------------------------------

$<HTMLButtonElement>('#setup-submit').addEventListener('click', () => void setupSubmit());
$<HTMLButtonElement>('#login-send').addEventListener('click', () => void loginSend());
$<HTMLButtonElement>('#login-verify').addEventListener('click', () => void loginVerify());
$<HTMLInputElement>('#login-otp').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void loginVerify();
});
$<HTMLButtonElement>('#dash-refresh').addEventListener('click', () => void loadDashboard());
$<HTMLButtonElement>('#config-edit').addEventListener('click', configEdit);
$<HTMLButtonElement>('#config-save').addEventListener('click', () => void configSave());
$<HTMLButtonElement>('#config-cancel').addEventListener('click', configCancel);
$<HTMLButtonElement>('#test-email').addEventListener('click', () => void testEmail());
$<HTMLButtonElement>('#dash-logout').addEventListener('click', () => {
  adminToken = '';
  localStorage.removeItem('openroom:admin-token');
  show('login-view');
  $<HTMLButtonElement>('#login-send').classList.remove('hidden');
  $<HTMLButtonElement>('#login-verify').classList.add('hidden');
  $<HTMLElement>('#login-otp-row').classList.add('hidden');
});

// Re-render the dashboard when the language changes.
document.addEventListener('openroom:lang', () => {
  if (lastCfg) renderDashboard();
});

void init();