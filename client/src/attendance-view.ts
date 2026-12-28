// RP-28/29: the admin dialog for one room's attendance — the table, the
// verified level of every row, and the .xlsx download of the same rows.
import './attendance.css';
import { t } from './i18n';
import { formatPresence, readAttendance, type AttendanceReport } from './attendance-model';

export function initAttendance() {
  const dialog = document.getElementById('attendance-dialog') as HTMLDialogElement | null;
  const rooms = document.getElementById('dash-rooms');
  if (!dialog || !rooms) return;
  const title = document.getElementById('attend-title')!;
  const meta = document.getElementById('attend-meta')!;
  const body = document.getElementById('attend-rows')!;
  const empty = document.getElementById('attend-empty')!;
  const download = document.getElementById('attend-download') as HTMLAnchorElement | null;
  const close = document.getElementById('attend-close') as HTMLButtonElement | null;
  let current: AttendanceReport | null = null;
  let busy = false;

  function paint(report: AttendanceReport | null, name: string) {
    current = report;
    title.textContent = t('attend.title', { name });
    body.replaceChildren();
    if (!report) {
      meta.textContent = t('attend.unreadable');
      empty.hidden = true;
      if (download) download.hidden = true;
      return;
    }
    meta.textContent = t('attend.summary', { n: String(report.rows.length), account: String(report.account), connection: String(report.connection) });
    for (const row of report.rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.name,
        row.role,
        t(row.verified === 'account' ? 'attend.account' : 'attend.connection'),
        formatPresence(row.presentMs),
        String(row.connections),
        row.open ? t('attend.open') : '—',
      ];
      for (const value of cells) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      tr.dataset.verified = row.verified;
      body.append(tr);
    }
    empty.hidden = report.rows.length > 0;
    if (download) {
      download.hidden = false;
      download.setAttribute('href', `/api/rooms/${encodeURIComponent(report.roomId)}/attendance.xlsx`);
    }
  }

  rooms.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement | null)?.closest('[data-attendance]') as HTMLButtonElement | null;
    if (!button || busy) return;
    const roomId = button.dataset.attendance!;
    const name = button.dataset.attendanceName ?? '';
    busy = true;
    paint(null, name);
    title.textContent = t('attend.title', { name });
    meta.textContent = t('attend.loading');
    if (!dialog.open) dialog.showModal();
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/attendance`, {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' },
      });
      const data = await response.json().catch(() => null);
      paint(response.ok ? readAttendance(data) : null, name);
    } catch { paint(null, name); }
    busy = false;
  });

  close?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  return { show() { /* opened from the room row */ } };
}
