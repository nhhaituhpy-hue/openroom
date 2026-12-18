import { api } from './api';
import { t, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

const TOKEN_KEY = 'openroom:host-token';
const EMAIL_KEY = 'openroom:host-email';

interface Room {
  roomId: string;
  inviteCode: string;
  hostEmail: string;
  name: string;
  createdAt: number;
  scheduledAt?: number;
  description?: string;
  inviteUrl: string;
  peers: number;
}

const token = localStorage.getItem(TOKEN_KEY) ?? '';
const email = localStorage.getItem(EMAIL_KEY) ?? '';

let allRooms: Room[] = [];
let query = '';

initI18n();
document.addEventListener('openroom:lang', () => render());

function logout(): void {
  void api('/api/auth/logout', { method: 'POST', token }).finally(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
    location.href = '/';
  });
}

function showError(msg: string): void {
  const el = $<HTMLElement>('#home-error');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function extractCode(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  const m = s.match(/[?&]invite=([A-Za-z0-9]+)/i);
  if (m) return m[1].toUpperCase();
  const parts = s.replace(/\/+$/, '').split('/');
  return parts[parts.length - 1].replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

const TILE_COLORS = ['tile-blue', 'tile-green', 'tile-purple', 'tile-pink', 'tile-amber', 'tile-teal'];

function tileColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TILE_COLORS[h % TILE_COLORS.length];
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hh = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const dayDiff = Math.round((startOfDay(d) - startOfDay(now)) / 86_400_000);
  if (dayDiff === 0) return `${t('home.today')} · ${hh}`;
  if (dayDiff === 1) return `${t('home.tomorrow')} · ${hh}`;
  if (dayDiff > 1) return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${hh}`;
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · ${hh}`;
}

function roomCard(r: Room): string {
  const live = r.peers > 0;
  const meta = r.scheduledAt ? fmtTime(r.scheduledAt) : t('home.instant');
  const tileIcon = r.scheduledAt ? 'calendar' : 'video';
  return `
    <div class="room-card">
      <div class="room-card-head">
        <span class="room-thumb ${tileColor(r.name)}">${icon(tileIcon, 18)}</span>
        <div class="room-title" title="${esc(r.name)}">${esc(r.name)}</div>
        ${live ? `<span class="live-badge"><span class="dot"></span>${r.peers}</span>` : ''}
      </div>
      <div class="room-meta muted">${esc(meta)}</div>
      ${r.description ? `<div class="room-desc muted">${esc(r.description)}</div>` : ''}
      <div class="room-actions">
        <button class="primary small" data-join="${esc(r.inviteCode)}">${icon('log-in', 14)}<span>${t('home.join')}</span></button>
        <button class="ghost icon-only" data-copy="${esc(r.inviteUrl)}" title="${t('home.copy')}">${icon('copy', 16)}</button>
        <button class="ghost icon-only danger" data-del="${esc(r.roomId)}" title="${t('home.delete')}">${icon('trash-2', 16)}</button>
      </div>
    </div>`;
}

function render(): void {
  const container = $('#rooms-container');
  const q = query.toLowerCase();
  const list = allRooms.filter(
    (r) => r.name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q),
  );
  const now = Date.now();
  const live = list.filter((r) => r.peers > 0);
  const upcoming = list
    .filter((r) => r.peers === 0 && r.scheduledAt && r.scheduledAt > now)
    .sort((a, b) => (a.scheduledAt as number) - (b.scheduledAt as number));
  const past = list
    .filter((r) => r.peers === 0 && (!r.scheduledAt || r.scheduledAt <= now))
    .sort((a, b) => b.createdAt - a.createdAt);

  const section = (title: string, items: Room[]): string =>
    items.length ? `<h2 class="section-title">${title}</h2><div class="room-grid">${items.map(roomCard).join('')}</div>` : '';

  let html = section(t('home.live'), live) + section(t('home.upcoming'), upcoming) + section(t('home.past'), past);

  if (!live.length && !upcoming.length && !past.length) {
    html = `
      <div class="empty-state">
        <div class="empty-icon">${icon('video', 34)}</div>
        <p>${t('home.empty')}</p>
        <button id="empty-new" class="primary">${icon('video', 16)}<span>${t('home.new')}</span></button>
      </div>`;
  }

  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) =>
    b.addEventListener('click', () => {
      location.href = `/?invite=${b.dataset.join}`;
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      void navigator.clipboard?.writeText(b.dataset.copy ?? '');
      const original = b.title;
      b.title = t('home.copied');
      setTimeout(() => (b.title = original), 1200);
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) =>
    b.addEventListener('click', () => void deleteRoom(b.dataset.del ?? '')),
  );
  $('#empty-new')?.addEventListener('click', () => void createInstant());
}

async function loadRooms(): Promise<void> {
  const container = $('#rooms-container');
  container.innerHTML = `<div class="loading"><span class="spinner"></span>${t('home.loading')}</div>`;
  try {
    const r = await api<{ rooms?: Room[]; error?: string }>('/api/rooms', { token });
    if (r.error) throw new Error(r.error);
    allRooms = r.rooms ?? [];
    render();
  } catch {
    // Error widget that offers a retry (Lucian #090 pattern: recovery as a continuation of the task).
    container.innerHTML = `
      <div class="error-widget">
        <div class="empty-icon">${icon('alert-triangle', 26)}</div>
        <p>${t('home.load.error')}</p>
        <button id="retry" class="primary">${icon('refresh-cw', 16)}<span>${t('home.retry')}</span></button>
      </div>`;
    $('#retry')?.addEventListener('click', () => void loadRooms());
  }
}

async function createRoom(opts: { name?: string; scheduledAt?: number; description?: string }): Promise<string | null> {
  try {
    const r = await api<{ inviteCode?: string; error?: string }>('/api/rooms', { method: 'POST', token, body: opts });
    if (r.error || !r.inviteCode) throw new Error(r.error ?? 'unknown');
    return r.inviteCode;
  } catch {
    return null;
  }
}

async function createInstant(): Promise<void> {
  const btn = $('#new-meeting');
  btn.disabled = true;
  const code = await createRoom({ name: t('home.instant.name') });
  if (code) location.href = `/?invite=${code}`;
  else {
    btn.disabled = false;
    showError(t('home.create.error'));
  }
}

async function deleteRoom(roomId: string): Promise<void> {
  if (!confirm(t('home.delete.confirm'))) return;
  try {
    const r = await api<{ ok?: boolean; error?: string }>(`/api/rooms/${roomId}`, { method: 'DELETE', token });
    if (r.error) return showError(t('home.delete.error'));
    allRooms = allRooms.filter((x) => x.roomId !== roomId);
    render();
  } catch {
    showError(t('home.delete.error'));
  }
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function openSchedule(): void {
  const next = new Date(Date.now() + 3_600_000);
  next.setMinutes(0, 0, 0);
  $<HTMLInputElement>('#sched-date').value = localDate(next);
  $<HTMLInputElement>('#sched-time').value = `${String(next.getHours()).padStart(2, '0')}:${String(next.getMinutes()).padStart(2, '0')}`;
  $<HTMLInputElement>('#sched-name').value = '';
  $<HTMLTextAreaElement>('#sched-desc').value = '';
  $<HTMLElement>('#sched-status').textContent = '';
  $<HTMLDialogElement>('#schedule-dialog').showModal();
}

async function scheduleMeeting(): Promise<void> {
  const status = $<HTMLElement>('#sched-status');
  const name = $<HTMLInputElement>('#sched-name').value.trim() || t('home.instant.name');
  const date = $<HTMLInputElement>('#sched-date').value;
  const time = $<HTMLInputElement>('#sched-time').value;
  if (!date || !time) {
    status.textContent = t('home.schedule.missing');
    return;
  }
  const dt = new Date(`${date}T${time}`);
  if (dt.getTime() <= Date.now()) {
    status.textContent = t('home.schedule.past');
    return;
  }
  status.textContent = t('home.schedule.creating');
  const desc = $<HTMLTextAreaElement>('#sched-desc').value.trim();
  const code = await createRoom({ name, scheduledAt: dt.getTime(), description: desc });
  if (code) {
    $<HTMLDialogElement>('#schedule-dialog').close();
    await loadRooms();
  } else {
    status.textContent = t('home.schedule.error');
  }
}

function bind(): void {
  $<HTMLElement>('#avatar').textContent = email.charAt(0).toUpperCase();
  $<HTMLElement>('#avatar').title = email;
  $('#logout').addEventListener('click', logout);
  $('#new-meeting').addEventListener('click', () => void createInstant());
  $('#schedule').addEventListener('click', openSchedule);
  $('#sched-submit').addEventListener('click', () => void scheduleMeeting());
  $('#sched-cancel').addEventListener('click', () => $<HTMLDialogElement>('#schedule-dialog').close());
  const dialog = $<HTMLDialogElement>('#schedule-dialog');
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  $('#join-btn').addEventListener('click', () => {
    const code = extractCode($<HTMLInputElement>('#join-code').value);
    if (code) location.href = `/?invite=${code}`;
  });
  $<HTMLInputElement>('#join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const code = extractCode($<HTMLInputElement>('#join-code').value);
      if (code) location.href = `/?invite=${code}`;
    }
  });
  $<HTMLInputElement>('#search').addEventListener('input', () => {
    query = $<HTMLInputElement>('#search').value;
    render();
  });
}

async function revealAdminLink(): Promise<void> {
  try {
    const me = await api<{ role?: string }>('/api/auth/me', { token });
    if (me.role === 'admin') $<HTMLElement>('#admin-link').classList.remove('hidden');
  } catch {
    /* non-admin / offline — leave hidden */
  }
}

if (!token || !email) {
  location.replace('/?tab=host');
} else {
  bind();
  void loadRooms();
  void revealAdminLink();
}