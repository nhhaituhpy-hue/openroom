import { lang, t } from './i18n';
import { api } from './api';
import { icon } from './icons';
import { drawQR, guestLink, type GuestInvite } from './invite-qr';
import { roomStrings } from './admin-room-strings';
import './admin-room.css';

export function roomRequest(value: string, waitingRoom: boolean) {
  const name = value.trim();
  if ((value && !name) || name.length > 120 || /[\x00-\x1f\x7f]/.test(value)) return null;
  return { name: name || t('home.instant.name'), waitingRoom };
}

interface Room extends GuestInvite {
  roomId: string;
  name: string;
  waitingRoom: boolean;
  inviteExpiresAt: number;
  e2ee?: string;
}

// Follow the room across refreshes, but bind each export to the code the user saw.
export function currentInvite(page: string, id: string, rooms: Room[], now: number, expectedCode?: string) {
  const room = rooms.find(r => r.roomId === id);
  if (!room || room.e2ee || !Number.isSafeInteger(room.inviteExpiresAt) ||
      (expectedCode !== undefined && room.inviteCode !== expectedCode)) return null;
  const link = guestLink(page, room, now);
  return link ? { room, link } : null;
}

type Message = keyof typeof roomStrings.en | 'copied' | 'session' | '';

export function initAdminRoom(refresh: () => Promise<void>): void {
  const root = document.querySelector<HTMLElement>('#admin-room')!;
  if (root.querySelector('form')) return;
  root.classList.add('admin-section');
  root.innerHTML = `
    <form id="admin-room-form" novalidate>
      <div>
        <h2 data-room-text="title"></h2>
        <p class="muted small" data-room-text="hint"></p>
      </div>
      <div class="edit-form">
        <label for="admin-room-name" data-room-text="name"></label>
        <input id="admin-room-name" type="text" autocomplete="off" aria-invalid="false" aria-describedby="admin-room-name-example">
        <span id="admin-room-name-example" data-room-text="example" hidden></span>
        <span id="admin-room-invalid" class="field-error" aria-live="polite"></span>
      </div>
      <label id="admin-room-wait-label"><input type="checkbox" id="admin-room-wait" checked><span data-room-text="wait"></span></label>
      <button type="submit" id="admin-room-create" class="primary big">${icon('video')}<span></span></button>
    </form>
    <div id="admin-room-result" hidden>
      <div id="admin-room-details">
        <h2 tabindex="-1"></h2>
        <p id="admin-room-hint" class="muted small"></p>
        <span id="admin-room-link" dir="ltr"></span>
        <p id="admin-room-until" class="muted small"></p>
        <div id="admin-room-actions">
          <a id="admin-room-join" class="primary">${icon('video', 18)}<span data-room-text="join"></span></a>
          <button class="ghost" id="admin-room-copy">${icon('copy', 18)}<span data-room-text="copy"></span></button>
          <button class="ghost" id="admin-room-download">${icon('download', 18)}<span></span></button>
          <button class="ghost" id="admin-room-another" data-room-text="another"></button>
        </div>
      </div>
      <canvas id="admin-room-qr" width="1024" height="1024" role="img"></canvas>
    </div>
    <p id="admin-room-status" role="status"></p>`;

  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#admin-room-${id}`)!;
  const form = get<HTMLFormElement>('form');
  const name = get<HTMLInputElement>('name');
  const waiting = get<HTMLInputElement>('wait');
  const create = get<HTMLButtonElement>('create');
  const result = get('result');
  const heading = result.querySelector('h2')!;
  const link = get('link');
  const canvas = get<HTMLCanvasElement>('qr');
  const copy = get<HTMLButtonElement>('copy');
  const save = get<HTMLButtonElement>('download');
  const join = get<HTMLAnchorElement>('join');
  const status = get('status');
  let roomId = '';
  let active: ReturnType<typeof currentInvite> = null;
  let message: Message = '';
  let revision = 0;
  let exporting = false;
  let expiry: number | undefined;

  function translate() {
    const text = roomStrings[lang()];
    root.querySelectorAll<HTMLElement>('[data-room-text]').forEach(el => {
      el.textContent = text[el.dataset.roomText as keyof typeof text];
    });
    name.placeholder = text.example;
    create.querySelector('span')!.textContent = create.disabled ? t('creating.room') : text.create;
    get('invalid').textContent = name.getAttribute('aria-invalid') === 'true' ? text.invalid : '';
    canvas.setAttribute('aria-label', t('qr.scan'));
    save.querySelector('span')!.textContent = t('qr.download');
    heading.textContent = active ? `${text.ready}: ${active.room.name}` : text.ready;
    get('hint').textContent = active ? `${text.share} ${active.room.waitingRoom ? t('qr.wait') : ''}` : '';
    get('until').textContent = active ? t('access.until', {
      date: new Date(active.room.inviteExpiresAt).toLocaleString(lang() === 'vi' ? 'vi-VN' : 'en-US', {
        dateStyle: 'medium', timeStyle: 'short',
      }),
    }) : '';
    status.toggleAttribute('data-error', !!message && message !== 'copied');
    status.textContent = message === 'copied' ? t('toast.copied') : message === 'session' ? t('session.ended') : message ? text[message] : '';
  }

  function validate() {
    const body = roomRequest(name.value, waiting.checked);
    name.setAttribute('aria-invalid', String(!body));
    name.setAttribute('aria-describedby', `admin-room-name-example${body ? '' : ' admin-room-invalid'}`);
    get('invalid').textContent = body ? '' : roomStrings[lang()].invalid;
    return body;
  }

  function display(invite: typeof active, notice: Message = '') {
    clearTimeout(expiry);
    active = invite;
    message = notice;
    canvas.width = 1024; // Erase the previous QR, including when the session ends.
    canvas.hidden = link.hidden = copy.hidden = save.hidden = join.hidden = !invite;
    link.textContent = invite?.link ?? '';
    join.removeAttribute('href');
    if (invite) {
      join.href = `/?room=${encodeURIComponent(invite.room.roomId)}`;
      try {
        drawQR(canvas.getContext('2d')!, canvas.width, invite.link);
      } catch {
        canvas.hidden = save.hidden = true;
        message = 'noQR';
      }
      const end = invite.room.inviteExpiresAt;
      expiry = window.setTimeout(() => {
        if (end > Date.now()) void verify();
        else { ++revision; exporting = false; display(null, 'stale'); }
      }, Math.min(2147483647, end - Date.now()));
    }
    copy.disabled = save.disabled = exporting;
    translate();
  }

  function reset() {
    ++revision;
    roomId = '';
    exporting = false;
    form.reset();
    name.disabled = waiting.disabled = create.disabled = form.hidden = false;
    result.hidden = true;
    validate();
    display(null);
  }

  async function verify(action?: 'copy' | 'download') {
    // A dashboard redraw just after creation must not swallow a pending user click.
    if (!roomId || exporting || (action && !active)) return;
    exporting = !!action;
    const code = active?.room.inviteCode;
    const request = ++revision;
    copy.disabled = save.disabled = true;
    try {
      const data = await api<{ rooms?: Room[]; error?: string }>('/api/rooms');
      if (request !== revision) return;
      if (data.error === 'unauthorized') return expiredSession();
      if (!Array.isArray(data.rooms)) return display(null, 'verification');
      const latest = currentInvite(location.origin, roomId, data.rooms, Date.now(), action ? code : undefined);
      if (!latest) {
        const replacement = action && currentInvite(location.origin, roomId, data.rooms, Date.now());
        return replacement ? display(replacement, 'changed') : display(null, 'stale');
      }
      display(latest, code && code !== latest.room.inviteCode ? 'changed' : '');
      if (action === 'copy') {
        try {
          await navigator.clipboard.writeText(latest.link);
          if (request === revision) { message = 'copied'; translate(); }
        } catch {
          if (request === revision) { message = 'manual'; translate(); }
        }
      } else if (action === 'download' && !canvas.hidden) {
        const a = document.createElement('a');
        a.download = 'OpenRoom-QR.png';
        a.href = canvas.toDataURL('image/png');
        a.click();
      }
    } catch {
      if (request === revision) display(null, 'verification');
    } finally {
      if (request === revision) exporting = copy.disabled = save.disabled = false;
    }
  }

  function expiredSession() {
    reset();
    message = 'session';
    translate();
    void refresh();
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (create.disabled || form.hidden) return;
    const body = validate();
    if (!body) return name.focus();
    const request = ++revision;
    message = '';
    name.disabled = waiting.disabled = create.disabled = true;
    translate();
    try {
      const response = await api<Room & { ok?: boolean; error?: string }>('/api/rooms', { method: 'POST', body });
      if (request !== revision) return;
      if (response.error === 'unauthorized') return expiredSession();
      if (response.ok !== true || !response.roomId || response.waitingRoom !== body.waitingRoom) throw new Error();
      roomId = response.roomId;
      const invite = currentInvite(location.origin, roomId, [response], Date.now());
      form.hidden = true;
      result.hidden = false;
      display(invite, invite ? '' : 'verification');
      heading.focus();
    } catch {
      if (request !== revision) return;
      message = 'unknown';
      name.disabled = waiting.disabled = create.disabled = false;
      translate();
      return;
    }
    await refresh();
  };
  name.oninput = () => validate();
  copy.onclick = () => void verify('copy');
  save.onclick = () => void verify('download');
  get('another').onclick = () => { reset(); name.focus(); };
  document.addEventListener('openroom:lang', translate);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void verify(); });
  window.addEventListener('pagehide', reset);
  // Dashboard reads, including room closure, replace the list after the request settles.
  const list = document.getElementById('dash-rooms');
  if (list) new MutationObserver(() => void verify()).observe(list, { childList: true });
  const dashboard = root.closest('#dash-view');
  if (dashboard) new MutationObserver(() => {
    if (dashboard.matches('.hidden, [hidden]')) reset();
  }).observe(dashboard, { attributes: true, attributeFilter: ['class', 'hidden'] });
  translate();
}
