import { api } from './api';
import { icon } from './icons';
import { lang, t } from './i18n';
import { drawQR, guestLink, type GuestInvite } from './invite-qr';

interface Room extends GuestInvite {
  roomId: string;
  name: string;
  waitingRoom?: boolean;
  e2ee?: string;
}

// The printed card is separate from the preview so its caption is always legible.
function download(canvas: HTMLCanvasElement, room: Room): void {
  const card = document.createElement('canvas');
  const ctx = card.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  card.width = canvas.width;
  const width = card.width;
  const font = '600 46px "Be Vietnam Pro", sans-serif';
  ctx.font = font;
  const lines: string[] = [];
  let line = '';
  for (const word of room.name.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width - 100) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  card.height = width + lines.length * 64 + 134;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, card.height);
  ctx.drawImage(canvas, 0, 0);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#2a2017';
  ctx.font = font;
  lines.forEach((text, i) => ctx.fillText(text, width / 2, width + 30 + i * 64, width - 100));
  ctx.font = 'bold 40px monospace';
  ctx.fillText(`OpenRoom  ·  ${room.inviteCode}`, width / 2, card.height - 66, width - 100);
  const a = document.createElement('a');
  a.download = 'OpenRoom-QR.png';
  a.href = card.toDataURL('image/png');
  a.click();
}

export function closeInviteQR(): void {
  document.querySelector<HTMLDialogElement>('#qr-dialog')?.close();
}

export function showInviteQR(roomId: string, code: string): void {
  if (!roomId || !code || document.querySelector('#qr-dialog')) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'qr-dialog';
  dialog.setAttribute('aria-labelledby', 'qr-name');
  dialog.setAttribute('aria-describedby', 'qr-note');
  dialog.innerHTML = `
    <header><span>${icon('qr', 19)} ${t('qr.title')}</span>
      <button id="qr-close" class="ghost icon-only" aria-label="${t('admin.close')}" autofocus>${icon('x')}</button>
    </header>
    <h2 id="qr-name">${t('qr.loading')}</h2>
    <div id="qr-card" hidden>
      <canvas width="1024" height="1024" role="img" aria-label="${t('qr.scan')}"></canvas>
      <div class="qr-caption">${t('home.code')} <b></b></div>
      <div id="qr-until"></div>
      <p id="qr-note">${t('qr.note')} <span id="qr-wait" hidden>${t('qr.wait')}</span></p>
      <p id="qr-protected" hidden>${t('qr.protected')}</p>
    </div>
    <p role="status"></p>
    <button id="qr-download" class="primary block" disabled>${icon('download', 18)} ${t('qr.download')}</button>`;
  const card = dialog.querySelector<HTMLElement>('#qr-card')!;
  const name = dialog.querySelector('h2')!;
  const canvas = dialog.querySelector('canvas')!;
  const save = dialog.querySelector<HTMLButtonElement>('#qr-download')!;
  const status = dialog.querySelector<HTMLElement>('[role=status]')!;
  let expiry: number | undefined;
  let revision = 0;
  function disable(message: string) {
    ++revision;
    clearTimeout(expiry);
    card.hidden = true;
    save.disabled = true;
    name.textContent = t('qr.title');
    status.textContent = message;
    canvas.width = 1024;
  }
  async function refresh(print = false) {
    const request = ++revision;
    save.disabled = true;
    try {
      // Never export a stale code from an old Home tab. Don't silently swap rooms or invites.
      const { rooms } = await api<{ rooms?: Room[] }>('/api/rooms');
      if (!dialog.open || revision !== request) return;
      if (!rooms) return disable(t('qr.error'));
      const room = rooms.find(r => r.roomId === roomId && r.inviteCode === code);
      const link = room && guestLink(location.origin, room);
      if (!room || !link) return disable(t('qr.stale'));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      drawQR(ctx, canvas.width, link);
      name.textContent = room.name;
      card.querySelector('b')!.textContent = code;
      card.querySelector<HTMLElement>('#qr-protected')!.hidden = !room.e2ee;
      card.querySelector<HTMLElement>('#qr-wait')!.hidden = !room.waitingRoom;
      const end = room.inviteExpiresAt;
      card.querySelector('#qr-until')!.textContent = end
        ? t('access.until', { date: new Date(end).toLocaleString(lang() === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }) })
        : t('access.legacy');
      clearTimeout(expiry);
      if (end) expiry = window.setTimeout(() => {
        if (end <= Date.now()) disable(t('qr.stale'));
        else void refresh();
      }, Math.min(2147483647, end - Date.now()));
      card.hidden = false;
      save.disabled = false;
      status.textContent = '';
      if (print) download(canvas, room);
    } catch {
      if (dialog.open && revision === request) disable(t('qr.error'));
    }
  }
  const onVisible = () => { if (!document.hidden && dialog.open) void refresh(); };
  document.addEventListener('visibilitychange', onVisible);
  dialog.querySelector<HTMLButtonElement>('#qr-close')!.onclick = () => dialog.close();
  save.onclick = () => void refresh(true);
  dialog.onclose = () => {
    clearTimeout(expiry);
    document.removeEventListener('visibilitychange', onVisible);
    dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  void refresh();
}
