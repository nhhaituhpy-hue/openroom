import { showInviteQR } from './invite-qr-dialog';
import { api } from './api';
import { bindLogout } from './logout';
import { generateKey, roomKey } from './sframe';
import { t, lang, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';
import './session.css';
import {dateText, type Clock} from './intermission';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

interface Room {
  roomId: string;
  inviteCode: string;
  inviteExpiresAt?: number;
  inviteRevoked?: boolean;
  waitingRoom?: boolean;
  hostEmail: string;
  name: string;
  createdAt: number;
  scheduledAt?: number;
  description?: string;
  inviteUrl: string;
  e2ee?: string;
  peers: number;
  clock?:Clock;
}

type Status = 'paused' | 'live' | 'upcoming' | 'past';

let email = '';

let allRooms: Room[] = [];
let query = '';
let loaded = false;
let expiryTimer: number | undefined;
let pendingDelete: Room | null = null;

const locale = (): string => (lang() === 'vi' ? 'vi-VN' : 'en-US');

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

function statusOf(r: Room, now: number): Status {
  if (r.clock?.pause) return 'paused';
  if (r.peers > 0) return 'live';
  if (r.scheduledAt && r.scheduledAt > now) return 'upcoming';
  return 'past';
}

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

function dayDiff(ts: number): number {
  return Math.round((startOfDay(new Date(ts)) - startOfDay(new Date())) / 86_400_000);
}

function dayLabel(ts: number): string {
  const diff = dayDiff(ts);
  if (diff === 0) return t('home.today');
  if (diff === 1) return t('home.tomorrow');
  const weekday = new Date(ts).toLocaleDateString(locale(), { weekday: 'long' });
  return weekday.charAt(0).toUpperCase() + weekday.slice(1);
}

// The stamp carries the calendar date; the meta line carries the weekday and time.
function dateStamp(ts: number): string {
  const d = new Date(ts);
  const month = lang() === 'vi' ? `Thg ${d.getMonth() + 1}` : d.toLocaleDateString('en-US', { month: 'short' });
  return `
    <div class="date-stamp">
      <span class="ds-top">${esc(month)}</span>
      <span class="ds-num">${d.getDate()}</span>
    </div>`;
}

function displayName(): string {
  const local = email.split('@')[0];
  return local.charAt(0).toUpperCase() + local.slice(1);
}

function agendaItem(r: Room, status: Status): string {
  const when = r.clock?.pause ? (r.clock.pause.until ? dateText(r.clock.pause.until) : t('break.manual')) : r.scheduledAt
    ? `${dayLabel(r.scheduledAt)} · ${clock(r.scheduledAt)}`
    : t('home.instant');
  // One filled button per screen region: only a live room or today's meeting gets it.
  const soon = status==='paused' || status === 'live' || (status === 'upcoming' && dayDiff(r.scheduledAt as number) === 0);
  const joinClass = soon ? 'primary' : status === 'upcoming' ? 'tonal' : 'ghost';
  const joinLabel = status==='paused' ? t('break.enter') : status === 'past' ? t('home.open') : t('home.join');
  const joinIcon = status === 'past' ? 'video' : 'log-in';
  const name = esc(r.name);
  const active = !r.inviteRevoked && (!r.inviteExpiresAt || r.inviteExpiresAt > Date.now());
  const expiration = r.inviteExpiresAt
    ? t('access.until', { date: new Date(r.inviteExpiresAt).toLocaleString(locale()) }) : t('access.legacy');
  return `
    <article class="agenda-item is-${status}">
      ${dateStamp(r.scheduledAt ?? r.createdAt)}
      <div class="room-body">
        <div class="room-title-line">
          <h3 class="room-title" title="${name}">${name}</h3>
          ${r.e2ee ? '<span class="code-chip">E2EE</span>' : ''}
          ${status==='paused' ? `<span class="pause-tag">${t('break.round',{n:String(r.clock?.round)})}</span>` : ''}
          ${status === 'live' ? `<span class="live-badge" title="${t('home.live.people', { n: String(r.peers) })}"><span class="dot"></span>${t('home.live.badge')}${icon('users', 13)}${r.peers}</span>` : ''}
        </div>
        <div class="room-meta">
          <span class="ico">${icon(r.scheduledAt ? 'clock' : 'video', 14)}${esc(when)}</span>
          <span class="code-chip" title="${t('home.code')}">${active ? esc(r.inviteCode) : t('access.closed')}</span>
          ${active ? `<span>${expiration}</span>` : ''}
          ${r.waitingRoom ? `<span>${t('waiting.title')}</span>` : ''}
        </div>
        ${r.description ? `<p class="room-desc">${esc(r.description)}</p>` : ''}
      </div>
      <div class="room-actions">
        <button class="${joinClass} compact" data-join="${esc(r.roomId)}">${icon(joinIcon, 16)}<span>${joinLabel}</span></button>
        <button class="ghost icon-only" ${active ? '' : 'disabled'} data-qr="${esc(r.roomId)}" title="${t('qr.title')}" aria-label="${t('qr.title')}: ${name}" aria-haspopup="dialog">${icon('qr', 19)}</button>
        <button class="ghost icon-only" data-access="${esc(r.roomId)}" title="${t('access.title')}" aria-label="${t('access.title')}: ${name}">${icon('settings', 18)}</button>
        <button class="ghost icon-only" ${active ? '' : 'disabled'} data-copy="${esc(r.inviteCode)}" title="${t('home.copy')}" aria-label="${t('home.copy')}: ${name}">${icon('copy', 18)}</button>
        <button class="ghost icon-only quiet-danger" data-del="${esc(r.roomId)}" title="${t('home.delete')}" aria-label="${t('home.delete')}: ${name}">${icon('trash-2', 18)}</button>
      </div>
    </article>`;
}

function renderIntro(live: number, upcoming: number, paused:number): void {
  const now = new Date();
  const h = now.getHours();
  const part = h < 11 ? 'morning' : h < 13 ? 'noon' : h < 18 ? 'afternoon' : 'evening';
  $('#today-line').textContent = now.toLocaleDateString(locale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  $('#greeting').textContent = t(`home.greet.${part}`, { name: displayName() });
  const bits: string[] = [];
  if (live) bits.push(t('home.summary.live', { n: String(live) }));
  if (paused) bits.push(`${t('break.waiting')}: ${paused}`);
  if (upcoming) bits.push(t('home.summary.upcoming', { n: String(upcoming) }));
  $('#summary-line').textContent = !loaded ? '' : bits.length ? bits.join(' · ') : t('home.summary.none');
}

function render(): void {
  const container = $('#rooms-container');
  const now = Date.now();
  const counts = { live: 0, upcoming: 0, paused: 0 };
  for (const r of allRooms) {
    const s = statusOf(r, now);
    if (s !== 'past') counts[s]++;
  }
  renderIntro(counts.live, counts.upcoming, counts.paused);
  if (!loaded) return;

  const q = query.trim().toLowerCase();
  const list = allRooms.filter(
    (r) =>
      !q ||
      r.name.toLowerCase().includes(q) ||
      (r.description ?? '').toLowerCase().includes(q) ||
      r.inviteCode.toLowerCase().includes(q),
  );
  const by = (s: Status): Room[] => list.filter((r) => statusOf(r, now) === s);
  const live = by('live');
  const upcoming = by('upcoming').sort((a, b) => (a.scheduledAt as number) - (b.scheduledAt as number));
  const past = by('past').sort((a, b) => (b.scheduledAt ?? b.createdAt) - (a.scheduledAt ?? a.createdAt));

  const section = (title: string, items: Room[], status: Status): string =>
    items.length
      ? `<div class="section-head-row"><h2 class="section-title">${title}</h2><span class="section-count">${items.length}</span></div>
         <div class="agenda">${items.map((r) => agendaItem(r, status)).join('')}</div>`
      : '';

  let html =
    section(t('home.live'), live, 'live') +
    section(t('break.waiting'),by('paused'),'paused') +
    section(t('home.upcoming'), upcoming, 'upcoming') +
    section(t('home.past'), past, 'past');

  if (!html) {
    html = q
      ? `<div class="empty-state">
           <div class="empty-icon">${icon('search', 30)}</div>
           <p>${t('home.search.none', { q: esc(query.trim()) })}</p>
           <button id="clear-search" class="ghost">${t('home.search.clear')}</button>
         </div>`
      : `<div class="empty-state">
           <div class="empty-icon">${icon('video', 30)}</div>
           <p>${t('home.empty')}</p>
           <button id="empty-new" class="primary">${icon('video', 18)}<span>${t('home.new')}</span></button>
         </div>`;
  }

  clearTimeout(expiryTimer);
  let next = Infinity;
  for (const r of list) {
    if (!r.inviteRevoked && r.inviteExpiresAt && r.inviteExpiresAt > now) next = Math.min(next, r.inviteExpiresAt);
  }
  if (Number.isFinite(next)) expiryTimer = window.setTimeout(render, Math.min(2147483647, next - now));
  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('[data-join]').forEach((b) =>
    b.addEventListener('click', () => {
      location.href = `/?room=${b.dataset.join}`;
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-qr]').forEach(b =>
    b.addEventListener('click', () => {
      const room = allRooms.find(r => r.roomId === b.dataset.qr);
      if (room) showInviteQR(room.roomId, room.inviteCode);
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      void navigator.clipboard?.writeText(`${location.origin}/?invite=${b.dataset.copy}`);
      const original = b.innerHTML;
      b.innerHTML = icon('check', 18);
      b.title = t('home.copied');
      setTimeout(() => {
        b.innerHTML = original;
        b.title = t('home.copy');
      }, 1400);
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-access]').forEach(b =>
    b.addEventListener('click', () => openAccess(allRooms.find(r => r.roomId === b.dataset.access)!)),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) =>
    b.addEventListener('click', () => askDelete(b.dataset.del ?? '')),
  );
  $('#empty-new')?.addEventListener('click', () => void createInstant());
  $('#clear-search')?.addEventListener('click', () => {
    $<HTMLInputElement>('#search').value = '';
    query = '';
    render();
  });
}

async function loadRooms(): Promise<void> {
  const container = $('#rooms-container');
  container.innerHTML = `<div class="loading"><span class="spinner"></span>${t('home.loading')}</div>`;
  try {
    const r = await api<{ rooms?: Room[]; error?: string }>('/api/rooms');
    if (r.error === 'unauthorized') {
      location.replace('/?tab=host');
      return;
    }
    if (r.error) throw new Error(r.error);
    allRooms = Array.isArray(r.rooms) ? r.rooms : [];
    loaded = true;
    render();
  } catch {
    container.innerHTML = `
      <div class="error-widget">
        <div class="empty-icon">${icon('alert-triangle', 28)}</div>
        <p>${t('home.load.error')}</p>
        <button id="retry" class="primary">${icon('refresh-cw', 18)}<span>${t('home.retry')}</span></button>
      </div>`;
    $('#retry')?.addEventListener('click', () => void loadRooms());
  }
}

function openAccess(room: Room): void {
  const dialog = $<HTMLDialogElement>('#access-dialog');
  const end = $<HTMLInputElement>('#access-end');
  const waiting = $<HTMLInputElement>('#access-wait');
  const cancel = $<HTMLButtonElement>('#access-cancel');
  const revoke = $<HTMLButtonElement>('#access-revoke');
  const rotate = $<HTMLButtonElement>('#access-rotate');
  const status = $('#access-status');
  const date = new Date(Math.max(Date.now(), room.scheduledAt ?? 0) + 7 * 86400000);
  end.value = `${localDate(date)}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  waiting.checked = !!room.waitingRoom;
  $('#access-name').textContent = room.name;
  status.textContent = '';
  cancel.disabled = rotate.disabled = false;
  revoke.disabled = !!room.inviteRevoked;
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  cancel.onclick = () => dialog.close();
  revoke.onclick = () => void change('revoke');
  rotate.onclick = () => void change('rotate');
  dialog.showModal();

  async function change(action: 'revoke' | 'rotate') {
    if (cancel.disabled) return;
    const inviteExpiresAt = new Date(end.value).getTime();
    if (action === 'rotate' && !(inviteExpiresAt > Date.now())) {
      status.textContent = t('break.invalid');
      end.focus();
      return;
    }
    cancel.disabled = rotate.disabled = revoke.disabled = true;
    status.textContent = '';
    try {
      const result = await api(`/api/rooms/${room.roomId}/access`, { method: 'POST',
        body: { action, inviteCode: room.inviteCode, inviteExpiresAt, waitingRoom: waiting.checked } });
      if (!result.ok) throw new Error();
      dialog.close();
      await loadRooms();
      (document.querySelector<HTMLButtonElement>(`[data-access="${room.roomId}"]`) ?? $('#new-meeting')).focus();
    } catch {
      status.textContent = t('access.failed');
      cancel.disabled = false;
      cancel.focus();
    }
  }
}

async function createRoom(opts: { waitingRoom?: boolean; name?: string; scheduledAt?: number; description?: string; e2ee?: string }): Promise<string | null> {
  try {
    const r = await api<{ inviteCode?: string; e2ee?: string; error?: string }>('/api/rooms', { method: 'POST', body: opts });
    if (r.e2ee !== opts.e2ee || r.error || !r.inviteCode) throw new Error(r.error ?? 'unknown');
    return r.inviteCode;
  } catch {
    return null;
  }
}

async function createInstant(): Promise<void> {
  const btn = $<HTMLButtonElement>('#new-meeting');
  if (btn.disabled) return;
  btn.disabled = true;
  showError('');
  const code = await createRoom({ name: t('home.instant.name') });
  if (code) location.href = `/?invite=${code}`;
  else {
    btn.disabled = false;
    showError(t('home.create.error'));
  }
}

function askDelete(roomId: string): void {
  const room = allRooms.find((x) => x.roomId === roomId);
  if (!room) return;
  pendingDelete = room;
  $('#confirm-title').textContent = t('home.del.title', { name: room.name });
  $('#confirm-status').textContent = '';
  $<HTMLButtonElement>('#confirm-ok').disabled = false;
  $<HTMLDialogElement>('#confirm-dialog').showModal();
}

async function confirmDelete(): Promise<void> {
  const room = pendingDelete;
  if (!room) return;
  const ok = $<HTMLButtonElement>('#confirm-ok');
  const status = $('#confirm-status');
  ok.disabled = true;
  status.textContent = t('home.del.pending');
  try {
    const r = await api<{ ok?: boolean; error?: string }>(`/api/rooms/${room.roomId}`, { method: 'DELETE' });
    if (r.error) throw new Error(r.error);
    allRooms = allRooms.filter((x) => x.roomId !== room.roomId);
    pendingDelete = null;
    $<HTMLDialogElement>('#confirm-dialog').close();
    render();
    $('#new-meeting').focus();
  } catch {
    ok.disabled = false;
    status.textContent = t('home.delete.error');
  }
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const protect = $<HTMLInputElement>('#sched-e2ee');
const secret = $<HTMLInputElement>('#sched-key');
function resetKey() {
  secret.value = '';
  protect.checked = false;
  $('#sched-secret').hidden = true;
}
protect.onchange = () => {
  if (!protect.checked) {
    $<HTMLButtonElement>('#sched-submit').disabled = false;
    $('#sched-status').textContent = '';
    return resetKey();
  }
  if (!crypto.subtle || !('RTCRtpScriptTransform' in window) || !/Chrom(e|ium)\//.test(navigator.userAgent)) {
    $<HTMLButtonElement>('#sched-submit').disabled = true;
    $('#sched-status').textContent = t('secure.failed');
    return;
  }
  $('#sched-status').textContent = '';
  secret.value = generateKey();
  $('#sched-secret').hidden = false;
  secret.select();
};
$('#schedule-dialog').addEventListener('close', resetKey);
function openSchedule(): void {
  if (protect.disabled) return;
  resetKey();
  const next = new Date(Date.now() + 3_600_000);
  next.setMinutes(0, 0, 0);
  $<HTMLInputElement>('#sched-date').value = localDate(next);
  $<HTMLInputElement>('#sched-date').min = localDate(new Date());
  $<HTMLInputElement>('#sched-time').value = `${String(next.getHours()).padStart(2, '0')}:00`;
  $<HTMLInputElement>('#sched-name').value = '';
  $<HTMLTextAreaElement>('#sched-desc').value = '';
  $<HTMLInputElement>('#sched-wait').checked = false;
  $('#sched-status').textContent = '';
  $<HTMLButtonElement>('#sched-submit').disabled = false;
  $<HTMLDialogElement>('#schedule-dialog').showModal();
}

async function scheduleMeeting(): Promise<void> {
  const status = $('#sched-status');
  const submit = $<HTMLButtonElement>('#sched-submit');
  if (submit.disabled) return;
  const name = $<HTMLInputElement>('#sched-name').value.trim();
  const date = $<HTMLInputElement>('#sched-date').value;
  const time = $<HTMLInputElement>('#sched-time').value;
  if (!name) {
    status.textContent = t('home.schedule.noname');
    $('#sched-name').focus();
    return;
  }
  if (!date || !time) {
    status.textContent = t('home.schedule.missing');
    return;
  }
  const dt = new Date(`${date}T${time}`);
  if (dt.getTime() <= Date.now()) {
    status.textContent = t('home.schedule.past');
    return;
  }
  submit.disabled = true;
  protect.disabled = true;
  status.textContent = t('home.schedule.creating');
  const desc = $<HTMLTextAreaElement>('#sched-desc').value.trim();
  const waitingRoom = $<HTMLInputElement>('#sched-wait').checked;
  let e2ee: string | undefined;
  if (protect.checked) {
    try { e2ee = (await roomKey(secret.value)).check; }
    catch { protect.disabled = submit.disabled = false; status.textContent = t('secure.failed'); return; }
  }
  const code = await createRoom({ name, scheduledAt: dt.getTime(), description: desc, waitingRoom, e2ee });
  protect.disabled = false;
  if (code) {
    $<HTMLDialogElement>('#schedule-dialog').close();
    await loadRooms();
  } else {
    submit.disabled = false;
    status.textContent = t('home.schedule.error');
  }
}

function joinByCode(): void {
  const code = extractCode($<HTMLInputElement>('#join-code').value);
  if (code) location.href = `/?invite=${code}`;
  else $('#join-code').focus();
}

function closeOnBackdrop(dialog: HTMLDialogElement): void {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
}

function bind(): void {
  $('#avatar').textContent = email.charAt(0).toUpperCase();
  $('#avatar').title = email;
  bindLogout($('#logout'), '/');
  $('#new-meeting').addEventListener('click', () => void createInstant());
  $('#schedule').addEventListener('click', openSchedule);
  $('#sched-submit').addEventListener('click', () => void scheduleMeeting());
  for (const id of ['#sched-cancel', '#sched-dismiss']) {
    $(id).addEventListener('click', () => $<HTMLDialogElement>('#schedule-dialog').close());
  }
  $('#confirm-cancel').addEventListener('click', () => $<HTMLDialogElement>('#confirm-dialog').close());
  $('#confirm-ok').addEventListener('click', () => void confirmDelete());
  closeOnBackdrop($<HTMLDialogElement>('#schedule-dialog'));
  closeOnBackdrop($<HTMLDialogElement>('#confirm-dialog'));
  $('#join-btn').addEventListener('click', joinByCode);
  $('#join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinByCode();
  });
  $<HTMLInputElement>('#search').addEventListener('input', () => {
    query = $<HTMLInputElement>('#search').value;
    render();
  });
}

async function init(): Promise<void> {
  initI18n();
  try {
    const me = await api<{ role?: string; email?: string }>('/api/auth/me');
    if (!me.email) return location.replace('/?tab=host');
    email = me.email;
    if (me.role === 'admin') $('#admin-link').classList.remove('hidden');
    document.addEventListener('openroom:lang', () => render());
    bind();
    render();
    await loadRooms();
  } catch {
    showError(t('err.unreachable'));
  }
}

void init();
