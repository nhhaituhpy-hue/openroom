import qrcode from 'qrcode-generator';

export interface GuestInvite {
  inviteCode: string;
  inviteRevoked?: boolean;
  inviteExpiresAt?: number;
}

export function guestLink(page: string, room: GuestInvite, now = Date.now()): string | null {
  if (room.inviteRevoked || (room.inviteExpiresAt !== undefined && !(room.inviteExpiresAt > now))) return null;
  if (typeof room.inviteCode !== 'string' || !/^[A-Z0-9]+$/.test(room.inviteCode)) return null;
  // Never forward the host URL, an API-supplied URL or a media-key fragment.
  const { protocol, origin } = new URL(page);
  if (protocol !== 'https:' && protocol !== 'http:') return null;
  return `${origin}/?invite=${room.inviteCode}`;
}

export function drawQR(ctx: CanvasRenderingContext2D, side: number, link: string): void {
  const qr = qrcode(0, 'M');
  qr.addData(link, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const scale = Math.floor(side / (n + 8)); // four quiet modules on every edge
  const offset = Math.floor((side - n * scale) / 2);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = '#000';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.isDark(y, x)) ctx.fillRect(offset + x * scale, offset + y * scale, scale, scale);
    }
  }
}
