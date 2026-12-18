import { api } from './api';
import './style.css';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

let adminToken = localStorage.getItem('openroom:admin-token') || '';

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

async function init(): Promise<void> {
  try {
    const status = await api<{ configured?: boolean }>('/api/admin/status');
    if (!status.configured) return show('setup-view');
    show('login-view');
    // If we already hold a valid admin token, go straight to the dashboard.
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

  if (!email) return showError('#setup-error', 'Nhập email quản trị.');
  if (domains.length === 0) return showError('#setup-error', 'Nhập ít nhất một domain (hoặc * cho mọi domain).');

  showError('#setup-error', 'Đang lưu…', false);
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/setup', {
      method: 'POST',
      body: { adminEmail: email, allowedDomains: domains, resendApiKey, fromEmail },
    });
    if (r.error) return showError('#setup-error', `Lỗi: ${r.error}`);
    showError('#setup-error', '');
    show('login-view');
    $<HTMLInputElement>('#login-email').value = email;
  } catch {
    showError('#setup-error', 'Không kết nối được máy chủ.');
  }
}

async function loginSend(): Promise<void> {
  const email = $<HTMLInputElement>('#login-email').value.trim().toLowerCase();
  if (!email) return showError('#login-error', 'Nhập email quản trị.');
  showError('#login-error', 'Đang gửi mã…', false);
  try {
    const r = await api<{ error?: string }>('/api/auth/request-otp', { method: 'POST', body: { email } });
    if (r.error) return showError('#login-error', `Lỗi: ${r.error}`);
    $<HTMLElement>('#login-otp-row').classList.remove('hidden');
    $<HTMLButtonElement>('#login-send').classList.add('hidden');
    $<HTMLButtonElement>('#login-verify').classList.remove('hidden');
    showError('#login-error', '');
    $<HTMLInputElement>('#login-otp').focus();
  } catch {
    showError('#login-error', 'Không kết nối được máy chủ.');
  }
}

async function loginVerify(): Promise<void> {
  const email = $<HTMLInputElement>('#login-email').value.trim().toLowerCase();
  const code = $<HTMLInputElement>('#login-otp').value.trim();
  if (!code) return showError('#login-error', 'Nhập mã OTP.');
  showError('#login-error', 'Đang xác nhận…', false);
  try {
    const r = await api<{ token?: string; role?: string; error?: string }>('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, code },
    });
    if (r.error || !r.token) return showError('#login-error', `Lỗi: ${r.error ?? 'unknown'}`);
    if (r.role !== 'admin') return showError('#login-error', 'Tài khoản này không phải admin.');
    adminToken = r.token;
    localStorage.setItem('openroom:admin-token', adminToken);
    await loadDashboard();
  } catch {
    showError('#login-error', 'Không kết nối được máy chủ.');
  }
}

interface RoomRecord {
  roomId: string;
  inviteCode: string;
  hostEmail: string;
  name: string;
  createdAt: number;
  inviteUrl?: string;
}

async function loadDashboard(): Promise<void> {
  show('dash-view');
  try {
    const [cfg, roomsRes] = await Promise.all([
      api<any>('/api/admin/config', { token: adminToken }),
      api<{ rooms?: RoomRecord[] }>('/api/rooms', { token: adminToken }),
    ]);

    $<HTMLDivElement>('#dash-config').innerHTML = `
      <div class="config-row"><span class="k">Email quản trị</span><span>${esc(cfg.email ?? '')}</span></div>
      <div class="config-row"><span class="k">Domain cho phép</span><span>${esc((cfg.allowedDomains ?? []).join(', '))}</span></div>
      <div class="config-row"><span class="k">From email</span><span>${esc(cfg.fromEmail ?? '')}</span></div>
      <div class="config-row"><span class="k">Resend</span><span>${cfg.resendConfigured ? '✅ Đã cấu hình' : '⚠️ Chưa cấu hình (OTP sẽ không gửi được)'}</span></div>
    `;

    renderRooms(roomsRes.rooms ?? []);
  } catch {
    adminToken = '';
    localStorage.removeItem('openroom:admin-token');
    show('login-view');
  }
}

function renderRooms(rooms: RoomRecord[]): void {
  const el = $<HTMLDivElement>('#dash-rooms');
  if (rooms.length === 0) {
    el.innerHTML = `<div class="empty-hint">Chưa có phòng nào.</div>`;
    return;
  }
  el.innerHTML = rooms
    .map(
      (r) => `
      <div class="room-row">
        <span class="r-name">${esc(r.name)}</span>
        <span class="r-code">${esc(r.inviteCode)}</span>
        <span class="r-host">${esc(r.hostEmail)}</span>
        <span class="muted">${new Date(r.createdAt).toLocaleString()}</span>
        <button data-copy="${esc(r.inviteCode)}">Copy mã</button>
        <button class="close" data-close="${esc(r.roomId)}">Đóng</button>
      </div>`,
    )
    .join('');
  el.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      const code = (b as HTMLElement).dataset.copy!;
      void navigator.clipboard?.writeText(`${location.origin}/?invite=${code}`);
    }),
  );
  el.querySelectorAll('[data-close]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm('Đóng phòng này? Mọi người sẽ bị ngắt kết nối.')) return;
      await api(`/api/rooms/${(b as HTMLElement).dataset.close}`, { method: 'DELETE', token: adminToken });
      await loadDashboard();
    }),
  );
}

$<HTMLButtonElement>('#setup-submit').addEventListener('click', () => void setupSubmit());
$<HTMLButtonElement>('#login-send').addEventListener('click', () => void loginSend());
$<HTMLButtonElement>('#login-verify').addEventListener('click', () => void loginVerify());
$<HTMLInputElement>('#login-otp').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void loginVerify();
});
$<HTMLButtonElement>('#dash-refresh').addEventListener('click', () => void loadDashboard());
$<HTMLButtonElement>('#dash-logout').addEventListener('click', () => {
  adminToken = '';
  localStorage.removeItem('openroom:admin-token');
  show('login-view');
  $<HTMLButtonElement>('#login-send').classList.remove('hidden');
  $<HTMLButtonElement>('#login-verify').classList.add('hidden');
  $<HTMLElement>('#login-otp-row').classList.add('hidden');
});

void init();