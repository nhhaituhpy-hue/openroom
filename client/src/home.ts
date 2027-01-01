import { bindReschedule } from './host-reschedule';
import { showBranding } from './branding';
import { registerPwa } from './pwa';
import { extractCode, takeActivation, roomScope, canReschedule, type HostAccount, type RoomOwnership } from './host-model';
import { hostText, translateHost } from './host-copy';
import { bindPassword } from './host-password';
import { showInviteQR } from './invite-qr-dialog';
import { api } from './api';
import { bindLogout } from './logout';
import { localDate, type ScheduleRoom } from './schedule-form';
import { bindSchedule } from './schedule-form-dialog';
import { dailyDays, monthlyDays, newSeriesId, weeklyDays } from './series-form';
import { scheduleText } from './schedule-form-copy';
import { t, lang, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';
import './session.css';
import './schedule-form.css';
import './host-home.css';
import {dateText, type Clock} from './intermission';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

interface Room extends ScheduleRoom, RoomOwnership {
  inviteCode: string;
  inviteRevoked?: boolean;
  waitingRoom?: boolean;
  hostEmail: string;
  createdAt: number;
  inviteUrl: string;
  peers: number;
  clock?:Clock;
}

type Status = 'paused' | 'live' | 'upcoming' | 'past';
const statusIcon: Record<Status, string> = { live: 'radio', paused: 'pause', upcoming: 'calendar', past: 'clock' };

let email = '';
let admin = false;
let activating = false;
let account: HostAccount | undefined;
let scope: 'all' | 'mine' | 'department' = 'all';
let openReschedule: ReturnType<typeof bindReschedule>;
let openSchedule: ReturnType<typeof bindSchedule>;
const calendarRequest = new URLSearchParams(location.search);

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
  if (account) return account.name;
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
  const ownership = roomScope(account, r);
  const owner = ownership === 'mine' ? hostText('mineLabel')
    : ownership ? [hostText('departmentLabel'), r.ownerName].filter(Boolean).join(' · ') : '';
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
        ${owner ? `<div class="host-owner" data-owner="${ownership}">${esc(owner)}</div>` : ''}
        <div class="room-meta">
          <span class="ico">${icon(r.scheduledAt ? 'clock' : 'video', 14)}${esc(when)}</span>
          <span class="${active ? 'code-chip' : 'inactive-invite'}" title="${t('home.code')}">${active ? esc(r.inviteCode) : t('access.closed')}</span>
          ${active ? `<span>${expiration}</span>` : ''}
          ${r.waitingRoom ? `<span>${t('waiting.title')}</span>` : ''}
        </div>
        ${r.description ? `<p class="room-desc">${esc(r.description)}</p>` : ''}
      </div>
      <div class="room-actions">
        <button class="${joinClass} compact" data-join="${esc(r.roomId)}" aria-label="${joinLabel}: ${name}">${icon(joinIcon, 16)}<span>${joinLabel}</span></button>
        ${canReschedule(account, r) ? `<button class="ghost icon-only" data-reschedule="${esc(r.roomId)}" aria-haspopup="dialog" title="${hostText('reschedule')}" aria-label="${hostText('reschedule')}: ${name}">${icon('edit', 18)}</button>` : ''}
        ${admin && r.scheduledAt ? `<button class="ghost icon-only" data-edit="${esc(r.roomId)}" aria-haspopup="dialog" title="${scheduleText('edit')}" aria-label="${scheduleText('edit')}: ${name}">${icon('edit', 18)}</button>` : ''}
        <button class="ghost icon-only" ${active ? '' : 'disabled'} data-qr="${esc(r.roomId)}" title="${t('qr.title')}" aria-label="${t('qr.title')}: ${name}" aria-haspopup="dialog">${icon('qr', 19)}</button>
        <button class="ghost icon-only" data-access="${esc(r.roomId)}" aria-haspopup="dialog" title="${t('access.title')}" aria-label="${t('access.title')}: ${name}">${icon('settings', 18)}</button>
        <button class="ghost icon-only" ${active ? '' : 'disabled'} data-copy="${esc(r.inviteCode)}" title="${t('home.copy')}" aria-label="${t('home.copy')}: ${name}">${icon('copy', 18)}</button>
        <button class="ghost icon-only quiet-danger" data-del="${esc(r.roomId)}" aria-haspopup="dialog" title="${t('home.delete')}" aria-label="${t('home.delete')}: ${name}">${icon('trash-2', 18)}</button>
      </div>
    </article>`;
}

function renderIntro(live: number, upcoming: number, paused:number): void {
  if (account) $('#host-role').textContent = hostText(account.role);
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
  const visible = account ? allRooms.filter(r => roomScope(account, r)) : allRooms;
  const scoped = scope === 'all' ? visible : visible.filter(r => roomScope(account, r) === scope);
  if (account?.role === 'manager') {
    $('#host-scopes').hidden = !loaded;
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-scope]')) {
      const key = button.dataset.scope;
      const n = key === 'all' ? visible.length : visible.filter(r => roomScope(account, r) === key).length;
      button.querySelector('.host-count')!.textContent = String(n);
      button.setAttribute('aria-pressed', String(scope === key));
    }
  }
  const counts = { live: 0, upcoming: 0, paused: 0 };
  for (const r of scoped) {
    const s = statusOf(r, now);
    if (s !== 'past') counts[s]++;
  }
  renderIntro(counts.live, counts.upcoming, counts.paused);
  if (!loaded) return;

  const q = query.trim().toLowerCase();
  const list = scoped.filter(
    (r) =>
      !q ||
      r.name.toLowerCase().includes(q) ||
      (r.ownerName ?? '').toLowerCase().includes(q) ||
      (r.description ?? '').toLowerCase().includes(q) ||
      r.inviteCode.toLowerCase().includes(q),
  );
  const by = (s: Status): Room[] => list.filter((r) => statusOf(r, now) === s);
  const live = by('live');
  const upcoming = by('upcoming').sort((a, b) => (a.scheduledAt as number) - (b.scheduledAt as number));
  const past = by('past').sort((a, b) => (b.scheduledAt ?? b.createdAt) - (a.scheduledAt ?? a.createdAt));

  const section = (title: string, items: Room[], status: Status): string =>
    items.length
      ? `<section class="room-group" data-status="${status}" aria-labelledby="rooms-${status}">
           <div class="section-head-row">
             ${icon(statusIcon[status], 19)}
             <h2 id="rooms-${status}" class="section-title">${title}</h2>
             <span class="section-count">${items.length}</span>
           </div>
           <div class="agenda">${items.map((r) => agendaItem(r, status)).join('')}</div>
         </section>`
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
      : scope === 'department'
      ? `<div class="empty-state">
           <div class="empty-icon">${icon('users', 30)}</div>
           <p>${hostText('none')}</p>
           <button id="host-show-all" class="ghost">${hostText('showAll')}</button>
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
  $('#host-show-all')?.addEventListener('click', () => {
    scope = 'all';
    render();
    $('[data-scope="all"]').focus();
  });
  container.querySelectorAll<HTMLButtonElement>('[data-reschedule]').forEach(b =>
    b.addEventListener('click', () => {
      const room = allRooms.find(r => r.roomId === b.dataset.reschedule);
      if (room && canReschedule(account, room)) openReschedule(room);
    }),
  );
  container.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(b =>
    b.addEventListener('click', () => {
      const room = allRooms.find(r => r.roomId === b.dataset.edit);
      if (room?.scheduledAt) openSchedule(room);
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
    $('#search').focus();
  });
}

async function loadRooms(): Promise<void> {
  const container = $('#rooms-container');
  container.innerHTML = `<div class="loading" role="status"><span class="spinner" aria-hidden="true"></span>${t('home.loading')}</div>`;
  try {
    const r = await api<{ rooms?: Room[]; error?: string }>('/api/rooms');
    if (activating) return;
    if (r.error === 'unauthorized') {
      location.replace('/?tab=host');
      return;
    }
    if (r.error) throw new Error(r.error);
    allRooms = Array.isArray(r.rooms) ? r.rooms : [];
    loaded = true;
    render();
    if (admin && (calendarRequest.has('edit') || calendarRequest.has('schedule'))) {
      const edit = calendarRequest.get('edit');
      const day = calendarRequest.get('schedule');
      calendarRequest.delete('edit');
      calendarRequest.delete('schedule');
      history.replaceState(null, '', '/home' + (calendarRequest.size ? `?${calendarRequest}` : ''));
      if (edit !== null) {
        const room = allRooms.find(r => r.roomId === edit);
        if (room?.scheduledAt) openSchedule(room);
        else showError(scheduleText('not-found'));
      } else if (day !== null) openSchedule(undefined, day);
    }
  } catch {
    container.innerHTML = `
      <div class="error-widget" role="alert">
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

// Use the input's actual width: admin links and translated buttons share its row.
function bindToolbarHints(): void {
  const fields = [$<HTMLInputElement>('#search'), $<HTMLInputElement>('#join-code')];
  const update = () => {
    for (const field of fields) {
      const example = $(`#${field.id}-hint`).textContent ?? '';
      // Reserve space for the longer English prompt and the native search clear button.
      field.placeholder = field.clientWidth >= 320 ? `${field.title} · ${example}` : example;
    }
  };
  const observer = new ResizeObserver(update);
  fields.forEach(field => observer.observe(field));
  document.addEventListener('openroom:lang', update);
  update();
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
  $('#avatar').textContent = displayName().charAt(0).toUpperCase();
  if (account) {
    openReschedule = bindReschedule(account, async id => {
      await loadRooms();
      (document.querySelector<HTMLButtonElement>(`[data-reschedule="${CSS.escape(id)}"]`) ?? $('#schedule')).focus();
    });
    for (const button of document.querySelectorAll<HTMLButtonElement>('[data-scope]')) {
      button.onclick = () => {
        scope = button.dataset.scope as typeof scope;
        render();
      };
    }
  }
  $('#avatar').title = email;
  bindLogout($('#logout'), '/');
  $('#new-meeting').addEventListener('click', () => void createInstant());
  openSchedule = bindSchedule(admin, () => allRooms.flatMap(r => [r.roomId, r.inviteCode]), async roomId => {
    await loadRooms();
    const button = roomId && document.querySelector<HTMLButtonElement>(`[data-edit="${CSS.escape(roomId)}"]`);
    (button || $('#schedule')).focus();
  });
  $('#schedule').addEventListener('click', () => openSchedule());

  // RP-25: preview the days of a weekly series, untick the ones to skip, book.
  const seriesDialog = $<HTMLDialogElement>('#series-dialog');
  const seriesList = $('#series-days');
  const seriesWeekday = $<HTMLSelectElement>('#series-weekday');
  const seriesStatus = $('#series-status');
  let seriesId = newSeriesId();
  const seriesStart = $<HTMLInputElement>('#series-start');
  const seriesCount = $<HTMLInputElement>('#series-count');
  // The weekday list is built once when the dialog opens: rebuilding it on
  // every preview would reset the chosen weekday.
  const fillWeekdays = () => {
    const chosen = seriesWeekday.value || '1';
    const names = new Intl.DateTimeFormat(lang() === 'vi' ? 'vi-VN' : 'en-US', { weekday: 'long', timeZone: 'UTC' });
    seriesWeekday.replaceChildren();
    for (let d = 0; d < 7; d++) {
      const option = document.createElement('option');
      option.value = String(d);
      option.textContent = names.format(new Date(Date.UTC(2024, 0, 7 + d)));
      seriesWeekday.append(option);
    }
    seriesWeekday.value = chosen;
  };
  const renderSeries = () => {
    const repeat = $<HTMLSelectElement>('#series-repeat').value;
    $('#series-dom-field').hidden = repeat !== 'monthly';
    const dom = Number($<HTMLInputElement>('#series-dom').value);
    const days = repeat === 'daily'
      ? dailyDays(seriesStart.value, Number(seriesCount.value))
      : repeat === 'monthly'
        ? monthlyDays(seriesStart.value, Number(seriesCount.value), dom >= 1 && dom <= 31 ? dom : undefined)
        : weeklyDays(seriesStart.value, Number(seriesWeekday.value), Number(seriesCount.value));
    seriesList.replaceChildren();
    for (const day of days) {
      const item = document.createElement('li');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.value = day;
      box.id = `series-day-${day}`;
      const label = document.createElement('label');
      label.htmlFor = box.id;
      label.textContent = day;
      item.append(box, label);
      seriesList.append(item);
    }
    seriesStatus.textContent = days.length ? '' : t('series.none');
  };
  const openSeries = () => {
    seriesId = newSeriesId();
    seriesStatus.textContent = '';
    fillWeekdays();
    renderSeries();
    seriesDialog.showModal();
  };
  $('#series').addEventListener('click', openSeries);
  $('#series-cancel').addEventListener('click', () => seriesDialog.close());
  $('#series-close').addEventListener('click', () => seriesDialog.close());
  for (const input of [seriesStart, seriesCount, seriesWeekday, $('#series-repeat'), $('#series-dom')]) input.addEventListener('change', renderSeries);
  $('#series-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const repeat = $<HTMLSelectElement>('#series-repeat').value;
    const dom = Number($<HTMLInputElement>('#series-dom').value);
    const days = repeat === 'daily'
      ? dailyDays(seriesStart.value, Number(seriesCount.value))
      : repeat === 'monthly'
        ? monthlyDays(seriesStart.value, Number(seriesCount.value), dom >= 1 && dom <= 31 ? dom : undefined)
        : weeklyDays(seriesStart.value, Number(seriesWeekday.value), Number(seriesCount.value));
    const skip = days.filter(day => {
      const box = document.querySelector<HTMLInputElement>(`#series-day-${day}`);
      return box && !box.checked;
    });
    const name = $<HTMLInputElement>('#series-name').value.trim();
    const keep = days.length - skip.length;
    if (!name || keep < 1) { seriesStatus.textContent = t('series.none'); return; }
    void api<{ created?: string[]; error?: string }>('/api/series', {
      method: 'POST',
      body: {
        seriesId, name, repeat, ...(repeat === 'monthly' ? { dayOfMonth: dom } : {}),
        weekday: Number(seriesWeekday.value), startDay: seriesStart.value,
        timeOfDay: $<HTMLInputElement>('#series-time').value, count: days.length - skip.length,
        skip, durationMinutes: 60, waitingRoom: true,
      },
    }).then((res) => {
      if (res.error) { seriesStatus.textContent = t(res.error === 'forbidden' ? 'series.adminOnly' : 'series.failed'); return; }
      seriesStatus.textContent = `${t('series.saved')} (${res.created?.length ?? 0})`;
    });
  });
  $('#confirm-cancel').addEventListener('click', () => $<HTMLDialogElement>('#confirm-dialog').close());
  $('#confirm-ok').addEventListener('click', () => void confirmDelete());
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
  const activation = takeActivation(location.hash, history);
  initI18n();
  translateHost();
  document.addEventListener('openroom:lang', translateHost);
  const showPassword = bindPassword();
  function activate(link: string | null) {
    activating = true;
    $('#home').hidden = true;
    showPassword(link);
  }
  // Opening a second link in the same tab can be a fragment-only navigation.
  window.addEventListener('hashchange', () => {
    const link = takeActivation(location.hash, history);
    if (link !== undefined) activate(link);
  });
  if (activation !== undefined) return activate(activation);
  try {
    const me = await api<{ role?: string; email?: string; account?: HostAccount }>('/api/auth/me');
    if (activating) return;
    if (!me.email) return location.replace('/?tab=host');
    email = me.email;
    admin = me.role === 'admin';
    account = me.account;
    if (account) {
      $('#host-department').textContent = account.departmentName;
      $('#host-account').hidden = false;
    }
    if (admin) {
      $('#admin-link').classList.remove('hidden');
      $('#calendar-link').classList.remove('hidden');
    }
    document.addEventListener('openroom:lang', () => render());
    bind();
    $('#home').hidden = false;
    bindToolbarHints();
    render();
    await loadRooms();
  } catch {
    if (activating) return;
    $('#home').hidden = false;
    showError(t('err.unreachable'));
  }
}

void init();
void showBranding();
registerPwa();
