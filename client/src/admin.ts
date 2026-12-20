import { initAdminRoom } from './admin-room';
import { allowedDomain, mailbox, sender } from './adminFields';
import { fieldFeedback } from './fieldFeedback';
import { api } from './api';
import { bindLogout } from './logout';
import { t, lang, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

let lastCfg: any = null;
let lastStats: any = null;
let lastRooms: RoomRecord[] = [];
let lastAnalytics: any = null;
let lastSessions: any[] = [];
let lastRecordings: any[] = [];
let setupStep = 1;
let dashboardVersion = 0;
let downloads: { recordingId: string; email: string; ts: number }[] = [];
const privacyDialog = $<HTMLDialogElement>('#privacy-dialog');
const daysInput = $<HTMLInputElement>('#retention-days');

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

const locale = (): string => (lang() === 'vi' ? 'vi-VN' : 'en-US');
const fmtDateTime = (ts: number): string =>
  new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const chip = (ok: boolean, text: string): string =>
  `<span class="${ok ? 'live-badge' : 'warn-badge'}">${icon(ok ? 'check' : 'alert-triangle', 13)}${text}</span>`;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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

const splitDomains = (text: string): string[] => text.split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean);
function domainError(value: string): string {
  const list = splitDomains(value);
  if (!list.length) return 'admin.err.missing.domains';
  return list.every(allowedDomain) ? '' : 'field.domains';
}
const fromError = (value: string) => !value || sender(value) ? '' : 'field.from';
const emailField = fieldFeedback('setup-email', value => mailbox(value) ? '' : 'field.email');
const setupDomains = fieldFeedback('setup-domains', domainError);
const setupFrom = fieldFeedback('setup-from', fromError);
const cfgDomains = fieldFeedback('cfg-domains', domainError);
const cfgFrom = fieldFeedback('cfg-from', fromError);

function checkFields(fields: ReturnType<typeof fieldFeedback>[], step?: number): boolean {
  const invalid = fields.filter(field => !field.check());
  if (!invalid.length) return true;
  if (step) { setupStep = step; updateWizard(); }
  invalid[0].input.focus();
  return false;
}

function configError(code: string, wizard: boolean): boolean {
  const from = wizard ? setupFrom : cfgFrom;
  const domains = wizard ? setupDomains : cfgDomains;
  let field;
  let message;
  if (code === 'invalid-from-email') {
    field = from;
    message = from.input.value.trim() ? 'field.from' : 'field.default';
  } else if (code === 'invalid-allowed-domains' || code === 'missing-allowed-domains') {
    field = domains;
    message = code === 'missing-allowed-domains' ? 'admin.err.missing.domains' : 'field.domains';
  } else if (wizard && code === 'invalid-admin-email') {
    field = emailField;
    message = 'field.email';
  } else return false;
  if (wizard) { setupStep = field === from ? 3 : 2; updateWizard(); }
  field.show(message);
  field.input.focus();
  return true;
}

function wizardNext(): void {
  if (setupStep === 2 && !checkFields([emailField, setupDomains])) return;
  if (setupStep === 3 && !checkFields([setupFrom])) return;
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
  initAdminRoom(loadDashboard);
  document.querySelectorAll('[data-next]').forEach((b) => b.addEventListener('click', wizardNext));
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', wizardBack));
  updateWizard();
  try {
    const status = await api<{ configured?: boolean; oidc?: boolean }>('/api/admin/status');
    if (status.oidc) $('#oidc-login').classList.remove('hidden');
    if (!status.configured) return show('setup-view');
    show('login-view');
    const me = await api<{ role?: string }>('/api/auth/me');
    if (me.role === 'admin') return await loadDashboard();
  } catch {
    show('setup-view');
  }
}

async function setupSubmit(): Promise<void> {
  if (!checkFields([emailField, setupDomains], 2) || !checkFields([setupFrom], 3)) return;
  const email = emailField.input.value.trim().toLowerCase();
  const domains = splitDomains(setupDomains.input.value);
  const fromEmail = setupFrom.input.value.trim();

  showError('#setup-error', t('admin.err.saving'), false);
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/setup', {
      method: 'POST',
      body: { adminEmail: email, allowedDomains: domains, fromEmail },
    });
    if (r.error && configError(r.error, true)) return;
    if (r.error) return showError('#setup-error', t('api.fallback', { code: r.error }));
    showError('#setup-error', '');
    if (!r.ok) return showError('#setup-error', t('admin.err.unreachable'));
    $('#claim-reminder').classList.remove('hidden');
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
    const r = await api<{ error?: string; debugCode?: string }>('/api/auth/request-otp', { method: 'POST', body: { email } });
    if (r.error) return showError('#login-error', t('api.fallback', { code: r.error }));
    $<HTMLElement>('#login-otp-row').classList.remove('hidden');
    $<HTMLButtonElement>('#login-send').classList.add('hidden');
    $<HTMLButtonElement>('#login-verify').classList.remove('hidden');
    showError('#login-error', '');
    $<HTMLInputElement>('#login-otp').value = r.debugCode ?? '';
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
    const r = await api<{ ok?: boolean; role?: string; error?: string }>('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, code },
    });
    if (r.error || !r.ok) return showError('#login-error', t('api.fallback', { code: r.error ?? 'unknown' }));
    if (r.role !== 'admin') return showError('#login-error', t('admin.err.not.admin'));
    $<HTMLInputElement>('#login-otp').value = '';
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
  const version = ++dashboardVersion;
  show('dash-view');
  try {
    const [cfg, stats, roomsRes, analytics, sessionsRes, recordingsRes, privacy] = await Promise.all([
      api<any>('/api/admin/config'),
      api<any>('/api/admin/stats'),
      api<{ rooms?: RoomRecord[] }>('/api/rooms'),
      api<any>('/api/admin/analytics'),
      api<{ meetings?: any[] }>('/api/admin/sessions'),
      api<{ recordings?: any[] }>('/api/recordings'),
      api('/api/admin/privacy'),
    ]);
    if (version !== dashboardVersion) return;
    if (cfg.error) return show('login-view');
    $('#privacy-section').hidden = !Number.isInteger(privacy.retentionDays) || !Array.isArray(privacy.downloads);
    daysInput.value = String(privacy.retentionDays ?? '');
    downloads = privacy.downloads ?? [];
    lastCfg = cfg;
    lastStats = stats;
    lastRooms = roomsRes.rooms ?? [];
    lastAnalytics = analytics;
    lastSessions = sessionsRes.meetings ?? [];
    lastRecordings = recordingsRes.recordings ?? [];
    renderDashboard();
  } catch {
    if (version !== dashboardVersion) return;
    show('login-view');
  }
}

function renderDashboard(): void {
  const cfg = lastCfg ?? {};
  const st = lastStats ?? {};

  $<HTMLElement>('#stat-rooms').textContent = String(st.totalRooms ?? '—');
  $<HTMLElement>('#stat-live').textContent = String(st.liveRooms ?? '—');
  $<HTMLElement>('#stat-peers').textContent = String(st.livePeers ?? '—');
  const emailStat = $<HTMLElement>('#stat-email');
  const provider = cfg.emailProvider === 'smtp' ? 'SMTP' : cfg.emailProvider === 'resend' ? 'Resend' : '';
  emailStat.textContent = t(provider ? 'admin.stat.email.on' : 'admin.stat.email.off');
  emailStat.classList.toggle('is-warn', !provider);

  $<HTMLDivElement>('#dash-config').innerHTML = `
    <div class="config-row"><span class="k">${t('admin.cfg.email')}</span><span>${esc(cfg.email ?? '')}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.domains')}</span><span>${esc((cfg.allowedDomains ?? []).join(', '))}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.from')}</span><span>${esc(cfg.fromEmail ?? '')}</span></div>
    <div class="config-row"><span class="k">${t('admin.stat.email')}</span>${chip(!!provider, provider || t('admin.stat.email.off'))}</div>
    <div class="config-row"><span class="k">Google Drive</span>${cfg.driveMode === 'oauth' ? chip(true, t('admin.drive.on.oauth')) : cfg.driveMode === 'service-account' ? chip(true, t('admin.drive.on.sa')) : `<span class="idle-badge">${t(cfg.driveMode === 'locked' ? 'admin.drive.locked' : 'admin.drive.off')}</span>`}</div>
  `;
  renderRooms(lastRooms);
  renderAnalytics(lastAnalytics);
  renderSessions(lastSessions);
  renderRecordings(lastRecordings);
  const files = new Map(lastRecordings.map(r => [r.id, r.fileName]));
  $('#download-audit').innerHTML = downloads.slice().reverse().map(d => `
    <div class="session-row">
      <time datetime="${new Date(d.ts).toISOString()}">${fmtDateTime(d.ts)}</time>
      <strong>${esc(d.email)}</strong><span>${esc(files.get(d.recordingId) ?? '')} (${esc(d.recordingId)})</span>
    </div>`).join('') || `<div class="empty-hint">${t('privacy.empty')}</div>`;
}

let privacyBusy = false;
async function updatePrivacy(purge: boolean): Promise<void> {
  if (privacyBusy) return;
  privacyBusy = true;
  dashboardVersion++;
  const controls = document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('#privacy-section :is(button,input)');
  controls.forEach(el => el.disabled = true);
  $('#privacy-status').textContent = $('#privacy-error').textContent = '';
  try {
    const result = await api('/api/admin/privacy', {
      method: purge ? 'DELETE' : 'PUT',
      body: purge ? undefined : { retentionDays: daysInput.valueAsNumber },
    });
    if (!result.ok) throw new Error('unconfirmed');
    await loadDashboard();
    $('#privacy-status').textContent = t(purge ? 'privacy.deleted' : 'admin.config.saved');
    privacyDialog.close();
  } catch {
    $(purge ? '#privacy-error' : '#privacy-status').textContent = t('privacy.error');
  } finally {
    controls.forEach(el => el.disabled = false);
    privacyBusy = false;
    if (purge && !privacyDialog.open) $('#purge-history').focus();
  }
}

$('#privacy-form').addEventListener('submit', e => { e.preventDefault(); void updatePrivacy(false); });
$('#purge-history').addEventListener('click', () => {
  $('#privacy-error').textContent = '';
  privacyDialog.showModal();
});
privacyDialog.addEventListener('cancel', e => { if (privacyBusy) e.preventDefault(); });
$('#privacy-cancel').addEventListener('click', () => privacyDialog.close());
$('#privacy-confirm').addEventListener('click', () => void updatePrivacy(true));

function renderAnalytics(an: any): void {
  if (!an) return;
  $<HTMLElement>('#an-total').textContent = String(an.totalSessions ?? '—');
  $<HTMLElement>('#an-joins').textContent = String(an.totalJoins ?? '—');
  $<HTMLElement>('#an-minutes').textContent = String(an.totalMinutes ?? '—');
  const daily: any[] = an.daily ?? [];
  const chart = $<HTMLElement>('#analytics-chart');
  if (daily.length === 0) {
    chart.innerHTML = '';
    return;
  }
  // Draw at the container's real width so labels are never scaled or squashed.
  const W = Math.max(480, Math.round(chart.clientWidth));
  const H = 190;
  const base = H - 30;
  const top = 22;
  const maxVal = Math.max(1, ...daily.map((d) => Math.max(d.sessions, d.joins)));
  const slot = W / daily.length;
  const bw = Math.min(18, Math.max(4, slot * 0.28));
  const scale = (v: number): number => (v / maxVal) * (base - top);
  let marks = `<line class="axis" x1="0" x2="${W}" y1="${base + 0.5}" y2="${base + 0.5}"/>`;
  daily.forEach((d, i) => {
    const cx = i * slot + slot / 2;
    const [y, m, day] = String(d.date).split('-').map(Number);
    const label = new Date(y, m - 1, day).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' });
    marks += `<text class="tick" x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle">${label}</text>`;
    const series: Array<[number, string, number]> = [
      [d.sessions, 'bar-a', cx - bw - 1],
      [d.joins, 'bar-b', cx + 1],
    ];
    for (const [v, cls, x] of series) {
      if (!v) continue;
      const h = Math.max(3, scale(v));
      marks += `<rect class="${cls}" x="${x.toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="3"/>`;
      marks += `<text class="val" x="${(x + bw / 2).toFixed(1)}" y="${(base - h - 5).toFixed(1)}" text-anchor="middle">${v}</text>`;
    }
  });
  chart.innerHTML =
    `<div class="chart-head"><span class="chart-title">${t('admin.chart.title', { n: String(daily.length) })}</span>` +
    `<span class="chart-legend"><span><i class="lg-a"></i>${t('admin.chart.sessions')}</span><span><i class="lg-b"></i>${t('admin.chart.joins')}</span></span></div>` +
    `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${t('admin.chart.title', { n: String(daily.length) })}">${marks}</svg>`;
}

function renderSessions(meetings: any[]): void {
  const el = $<HTMLDivElement>('#dash-sessions');
  if (meetings.length === 0) {
    el.innerHTML = `<div class="empty-hint">${t('admin.sessions.empty')}</div>`;
    return;
  }
  el.innerHTML = meetings
    .map(
      (m) => `
      <div class="session-row">
        <span class="s-name">${esc(m.roomName)}</span>
        <span class="s-meta">${esc(m.hostEmail)}</span>
        <span class="s-meta">${fmtDateTime(m.createdAt)}</span>
        <span class="s-meta">${m.durationMin==null?'—':t('admin.session.min', { n: String(m.durationMin) })}</span>
        ${m.clock?.round ? `<span class="s-meta">${t('break.part',{n:String(m.clock.round)})}</span>` : ''}
        ${m.clock?.pause ? `<span class="idle-badge">${t('break.waiting')}</span>` : ''}
        <span class="s-meta">${t('admin.session.peak')} ${m.peakPeers ?? 0}</span>
        <span class="s-meta">${t('admin.session.joins')} ${m.joins ?? 0}</span>
      </div>`,
    )
    .join('');
}

function renderRecordings(recordings: any[]): void {
  const el = $<HTMLDivElement>('#dash-recordings');
  if (recordings.length === 0) {
    el.innerHTML = `<div class="empty-hint">${t('admin.recordings.empty')}</div>`;
    return;
  }
  el.innerHTML = recordings
    .map(
      (r) => `
      <div class="room-row">
        <span class="r-name">${esc(r.fileName)}</span>
        <span class="r-host">${esc(r.roomName)}</span>
        <span class="r-host">${formatSize(r.size)} · ${fmtDateTime(r.uploadedAt)}</span>
        ${r.driveId ? `<span class="live-badge">${icon('check', 12)} Drive</span>` : ''}
        <button data-dlrec="${esc(r.id)}">${t('admin.recording.download')}</button>
        <button class="close" data-delrec="${esc(r.id)}">${t('admin.recording.delete')}</button>
      </div>`,
    )
    .join('');
  el.querySelectorAll('[data-dlrec]').forEach((b) =>
    b.addEventListener('click', () => void downloadRecording((b as HTMLElement).dataset.dlrec!)),
  );
  el.querySelectorAll('[data-delrec]').forEach((b) =>
    b.addEventListener('click', async () => {
      if (!confirm(`${t('admin.recording.delete')}?`)) return;
      await api(`/api/recordings/${(b as HTMLElement).dataset.delrec}`, { method: 'DELETE' });
      await loadDashboard();
    }),
  );
}

async function downloadRecording(id: string): Promise<void> {
  try {
    const resp = await fetch(`/api/recordings/${id}`, { credentials: 'same-origin' });
    if (resp.status === 401) return location.replace('/admin');
    if (!resp.ok) throw new Error('download failed');
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `recording-${id}.webm`;
    a.click();
    URL.revokeObjectURL(url);
    await loadDashboard();
  } catch {
    window.alert(t('session.downloadError'));
  }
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
        <span class="r-host">${fmtDateTime(r.createdAt)}</span>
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
      await api(`/api/rooms/${(b as HTMLElement).dataset.close}`, { method: 'DELETE' });
      await loadDashboard();
    }),
  );
}

// ---- config editing -------------------------------------------------------

function configEdit(): void {
  const cfg = lastCfg ?? {};
  cfgDomains.show('');
  cfgFrom.show('');
  cfgDomains.input.value = (cfg.allowedDomains ?? []).join(', ');
  cfgFrom.input.value = cfg.fromEmail ?? '';
  $<HTMLInputElement>('#cfg-drive-folder').value = cfg.driveFolderId ?? '';
  $<HTMLElement>('#drive-status').textContent = '';
  $<HTMLButtonElement>('#drive-disconnect').disabled = !['locked', 'oauth'].includes(cfg.driveMode);
  $<HTMLElement>('#drive-redirect-uri').textContent = `${location.origin}/api/drive/oauth-callback`;
  $<HTMLElement>('#config-edit-form').classList.remove('hidden');
  $<HTMLButtonElement>('#config-edit').classList.add('hidden');
  $<HTMLElement>('#config-status').textContent = '';
}

async function configSave(): Promise<void> {
  const status = $<HTMLElement>('#config-status');
  status.textContent = '';
  if (!checkFields([cfgDomains, cfgFrom])) return;
  const domains = splitDomains(cfgDomains.input.value);
  const fromEmail = cfgFrom.input.value.trim();
  const driveFolderId = $<HTMLInputElement>('#cfg-drive-folder').value.trim();
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/config', {
      method: 'PUT',
      body: {
        allowedDomains: domains,
        fromEmail,
        driveFolderId,
      },
    });
    if (r.error && configError(r.error, false)) return;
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
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/test-email', { method: 'POST' });
    status.textContent = r.error ? t('admin.test.failed') : t('admin.test.sent');
  } catch {
    status.textContent = t('admin.test.failed');
  }
}

async function driveConnect(): Promise<void> {
  const status = $<HTMLElement>('#drive-status');
  if (!lastCfg?.oauthReady) {
    status.textContent = t('admin.drive.missing');
    return;
  }
  try {
    const redirectUri = `${location.origin}/api/drive/oauth-callback`;
    const r = await api<{ url?: string }>(
      `/api/admin/drive/oauth-url?redirectUri=${encodeURIComponent(redirectUri)}`,
    );
    if (r.url) window.location.href = r.url;
    else status.textContent = t('admin.config.failed');
  } catch {
    status.textContent = t('admin.config.failed');
  }
}

async function driveDisconnect(): Promise<void> {
  try {
    const r = await api('/api/admin/drive/oauth', { method: 'DELETE' });
    if (!r.ok) throw new Error();
    configCancel();
    await loadDashboard();
  } catch {
    $<HTMLElement>('#drive-status').textContent = t('admin.config.failed');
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
$<HTMLButtonElement>('#drive-connect').addEventListener('click', () => void driveConnect());
$<HTMLButtonElement>('#drive-disconnect').addEventListener('click', () => void driveDisconnect());
bindLogout($('#dash-logout'), '/admin');

// Re-render the dashboard when the language changes.
document.addEventListener('openroom:lang', () => {
  if (lastCfg) renderDashboard();
});

// The chart is drawn in real pixels, so redraw it when the layout width changes.
let resizeRaf = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    if (lastAnalytics) renderAnalytics(lastAnalytics);
  });
});

void init();