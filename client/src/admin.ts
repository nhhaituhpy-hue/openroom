import { initStoragePolicy } from './storage-policy';
import { showBranding } from './branding';
import { initStorageReport } from './storage-report';
import { initResources } from './resources';
import { initUsage } from './usage';
import { initConfigBackup } from './config-backup';
import { initConfigRestore } from './config-restore';
import { initBrandingAdmin } from './branding-admin';
import { initWebhook } from './webhook';
import { initAttendance } from './attendance-view';
import { initDocuments } from './documents-view';
import { initTemplates } from './templates-view';
import { initReminders } from './reminder-view';
import { copyCode } from './invite-copy';
import { initDriveSettings } from './drive-settings';
import { initAdminRoom } from './admin-room';
import { initProtection } from './protection';
import { initDepartments } from './departments';
import { initApiKeys } from './api-keys';
import { renderMailSettings } from './mail-settings';
import { allowedDomain, mailbox, strongPassword } from './adminFields';
import { fieldFeedback } from './fieldFeedback';
import { api } from './api';
import { bindLogout } from './logout';
import { t, lang, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';
import './wrapping-select.css';
import { initAi } from './ai';
import { initSummaryGateway } from './ai-gateway';
import { initRecordingLibrary } from './recording-library';
import './admin-workspace.css';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

let lastCfg: any = null;
let lastStats: any = null;
let lastRooms: RoomRecord[] = [];
let lastAnalytics: any = null;
let lastSessions: any[] = [];
let lastRecordings: any[] = [];
let dashboardVersion = 0;
let downloads: { recordingId: string; email: string; ts: number }[] = [];
const departments = initDepartments($('#departments'), sessionExpired);
const apiKeys = initApiKeys($('#api-keys'));
const protection = initProtection($('#protection-settings'), api, sessionExpired);
const storage = initStoragePolicy();
initStorageReport();
initResources();
const usage = initUsage();
const configBackup = initConfigBackup();
const configRestore = initConfigRestore();
const brandingAdmin = initBrandingAdmin();
const webhookAdmin = initWebhook();
initAttendance();
initDocuments();
initTemplates();
initReminders();
void showBranding();
const drive = initDriveSettings(cfg => {
  storage.load(cfg);
  lastCfg = cfg;
  renderDashboard();
});
const privacyDialog = $<HTMLDialogElement>('#privacy-dialog');
const daysInput = $<HTMLInputElement>('#retention-days');

function showError(id: string, msg: string, isError = true): void {
  const el = $(id);
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
  el.classList.toggle('error', isError);
}

// Only the group labels are new; the controls still use their own dictionaries.
const sectionLabels = {
  sections: { en: 'Sections', vi: 'Mục lục' },
  overview: { en: 'Overview', vi: 'Tổng quan' },
  meetings: { en: 'Meetings', vi: 'Cuộc họp' },
  access: { en: 'Access & settings', vi: 'Truy cập và cài đặt' },
  storage: { en: 'Storage & load', vi: 'Lưu trữ và tải' },
  integrations: { en: 'AI & integrations', vi: 'AI và tích hợp' },
  data: { en: 'Backup & privacy', vi: 'Sao lưu và riêng tư' },
  keys: { en: 'API keys', vi: 'Khóa API' },
};

function initAdminIndex() {
  const nav = $('#admin-index');
  const menu = $('#admin-menu');
  const current = $('#admin-current');
  const sections = Array.from(nav.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'), link => ({
    link, target: $(link.hash),
  }));
  const expand = (open: boolean) => menu.setAttribute('aria-expanded', String(open));
  menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true');
  nav.addEventListener('click', event => {
    if ((event.target as Element).closest('a')) expand(false);
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      expand(false);
      menu.focus();
    }
  });
  nav.addEventListener('focusout', event => {
    if (!nav.contains(event.relatedTarget as Node | null)) expand(false);
  });

  // Track the visible section, not just the last fragment. No form or data refresh.
  function markCurrent() {
    if (nav.hidden) return;
    const edge = nav.offsetHeight + 24;
    let active = sections[0];
    for (const section of sections) {
      if (section.target.getBoundingClientRect().top <= edge) active = section;
    }
    // A short final group cannot always reach the sticky bar on tall screens.
    if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1) {
      active = sections[sections.length - 1];
    }
    if (!active.link.hasAttribute('aria-current')) {
      nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
      active.link.setAttribute('aria-current', 'location');
    }
    const label = active.link.textContent ?? '';
    if (label !== current.textContent) current.textContent = label;
  }
  function translate() {
    for (const el of document.querySelectorAll<HTMLElement>('[data-admin-label]')) {
      el.textContent = sectionLabels[el.dataset.adminLabel as keyof typeof sectionLabels][lang()];
    }
    markCurrent();
  }
  translate();
  document.addEventListener('openroom:lang', translate);
  window.addEventListener('scroll', markCurrent, { passive: true });
  new ResizeObserver(markCurrent).observe($('.admin-main'));
  return {
    show() {
      if (!nav.hidden) return;
      nav.hidden = false;
      // Native fragment navigation ran while the authenticated content was hidden.
      sections.find(({ link }) => link.hash === location.hash)?.target.scrollIntoView();
      markCurrent();
    },
    hide() { nav.hidden = true; expand(false); },
  };
}
const adminIndex = initAdminIndex();

function show(view: string): void {
  if (view !== 'dash-view') {
    adminIndex.hide();
    departments.hide(); apiKeys.hide(); protection.clear(); drive.clear(); storage.clear(); ai.clear(); gw.clear();
  }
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

// Only a confirmed unclaimed status can show the wizard. Failure never falls back to setup.
const splitDomains = (text: string) => text.split(/[,\n]/).map(s => s.trim().toLowerCase()).filter(Boolean);
const cfgDomains = fieldFeedback('cfg-domains', value => splitDomains(value).every(allowedDomain) ? '' : 'field.domains');
const nameField = fieldFeedback('setup-name', value => value && value.length <= 80 && !/[\x00-\x1f\x7f]/.test(value) ? '' : 'owner.nameError');
const emailError = (value: string) => mailbox(value) ? '' : 'field.email';
const emailField = fieldFeedback('setup-email', emailError);
const loginEmail = fieldFeedback('login-email', emailError);
const loginPassword = fieldFeedback('login-password', value => value ? '' : 'owner.invalid');
const newPassword = (id: string) => fieldFeedback(id, () => strongPassword($<HTMLInputElement>(`#${id}`).value) ? '' : 'owner.weak');
const passwordField = newPassword('setup-password');
const enrollField = newPassword('enroll-password');

function checkFields(...fields: ReturnType<typeof fieldFeedback>[]): boolean {
  const first = fields.filter(field => !field.check())[0];
  first?.input.focus();
  return !first;
}

function blocked(key: string): void {
  show('setup-view');
  $('#owner-form').classList.add('hidden');
  const message = $('#owner-blocked');
  message.dataset.i18n = key;
  message.textContent = t(key);
  message.classList.remove('hidden');
}

function bindForm(id: string, submit: () => Promise<void>, error: string): void {
  const form = $<HTMLFormElement>(id);
  const button = form.querySelector('button')!;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    showError(error, '');
    try { await submit(); }
    catch { showError(error, t('admin.err.unreachable')); }
    finally { button.disabled = false; }
  });
}

async function init(): Promise<void> {
  initI18n();
  initAdminRoom(loadDashboard);
  bindForm('#owner-form', setupSubmit, '#setup-error');
  bindForm('#login-form', passwordLogin, '#login-error');
  bindForm('#enroll-form', enroll, '#enroll-error');
  $('#owner-skip').onclick = () => void loadDashboard();
  $('#owner-mail').onclick = async () => {
    await loadDashboard();
    $('#mail-settings').scrollIntoView({ block: 'start' });
  };
  try {
    const status = await api('/api/admin/status');
    if (status.configured === false) {
      if (!status.setupOpen) return blocked('owner.closed');
      $('#owner-form').classList.remove('hidden');
      return show('setup-view');
    }
    if (!status.configured) return blocked('admin.err.unreachable');
    $('#oidc-login').classList.toggle('hidden', !status.oidc);
    $('#password-login').classList.toggle('hidden', !status.hasPassword);
    $('#login-send').classList.toggle('hidden', !status.otp);
    if (!status.hasPassword && !status.otp && !status.oidc) showError('#login-error', t('owner.noLogin'));
    const me = await api('/api/auth/me');
    if (me.role === 'admin') return await loadDashboard();
    show('login-view');
  } catch { blocked('admin.err.unreachable'); }
}

async function setupSubmit(): Promise<void> {
  if (!checkFields(nameField, emailField, passwordField)) return;
  const email = emailField.input.value.trim().toLowerCase();
  const r = await api('/api/admin/setup', { method: 'POST', body: {
    name: nameField.input.value.trim(), adminEmail: email, password: passwordField.input.value,
  } });
  if (r.error === 'setup-closed' || r.error === 'already-configured') return location.reload();
  if (r.error === 'invalid-from-email') return showError('#setup-error', t('field.default'));
  if (r.error === 'weak-password') return passwordField.show('owner.weak');
  if (r.error === 'invalid-name') return nameField.show('owner.nameError');
  if (r.error === 'invalid-admin-email') return emailField.show('field.email');
  if (!r.ok) return showError('#setup-error', t(r.error === 'rate-limited' ? 'owner.limited' : 'admin.err.unreachable'));
  passwordField.input.value = '';
  loginEmail.input.value = email;
  $('#password-login').classList.remove('hidden');
  $('#owner-form').classList.add('hidden');
  $('#owner-optional').classList.remove('hidden');
  $('#owner-optional h1').focus();
}

async function passwordLogin(): Promise<void> {
  if ($('#password-login').classList.contains('hidden')) {
    if (!$('#login-send').classList.contains('hidden')) await loginSend();
    return;
  }
  if (!checkFields(loginEmail, loginPassword)) return;
  const r = await api('/api/auth/password', { method: 'POST', body: {
    email: loginEmail.input.value.trim(), password: loginPassword.input.value,
  } });
  loginPassword.input.value = '';
  if (!r.ok) {
    loginPassword.show(r.error === 'rate-limited' ? 'owner.limited' : 'owner.invalid');
    loginPassword.input.focus();
    return;
  }
  const me = await api('/api/auth/me');
  if (me.role === 'host') return location.replace('/home');
  if (me.role !== 'admin') return showError('#login-error', t('admin.err.not.admin'));
  await loadDashboard();
}

async function enroll(): Promise<void> {
  if (!checkFields(enrollField)) return;
  const r = await api('/api/admin/password', { method: 'POST', body: { password: enrollField.input.value } });
  if (!r.ok) return enrollField.show(r.error === 'rate-limited' ? 'owner.limited' :
    r.error === 'weak-password' ? 'owner.weak' : 'admin.config.failed');
  enrollField.input.value = '';
  $('#owner-saved').classList.remove('hidden');
  await loadDashboard();
}

async function loginSend(): Promise<void> {
  const email = $<HTMLInputElement>('#login-email').value.trim().toLowerCase();
  if (!checkFields(loginEmail)) return;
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
  scheduledAt?: number;
  reminder?: { enabled: boolean; leadMinutes: number };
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
    if (cfg.error || !cfg.email) return show('login-view');
    $('#owner-enroll').classList.toggle('hidden', !!cfg.hasPassword);
    void renderMailSettings();
    departments.show();
    apiKeys.show();
    void protection.show();
    ai.show();
    usage?.show();
    configBackup?.show();
    configRestore?.show();
    brandingAdmin?.show();
    webhookAdmin?.show();
    gw.show();
    $('#privacy-section').hidden = !Number.isInteger(privacy.retentionDays) || !Array.isArray(privacy.downloads);
    daysInput.value = String(privacy.retentionDays ?? '');
    downloads = privacy.downloads ?? [];
    lastCfg = cfg;
    drive.load(cfg);
    storage.load(cfg);
    lastStats = stats;
    lastRooms = roomsRes.rooms ?? [];
    lastAnalytics = analytics;
    lastSessions = sessionsRes.meetings ?? [];
    lastRecordings = recordingsRes.recordings ?? [];
    renderDashboard();
    adminIndex.show();
  } catch {
    if (version !== dashboardVersion) return;
    show('login-view');
  }
}

function renderDashboard(): void {
  $<HTMLAnchorElement>('#project-guide').href = `https://nhhaituhpy-hue.github.io/openroom/?lang=${lang()}`;
  const cfg = lastCfg ?? {};
  const st = lastStats ?? {};
  $('#owner-greeting').textContent = cfg.name ? t('owner.greeting', { name: cfg.name }) : t('admin.dash.lede');

  $<HTMLElement>('#stat-rooms').textContent = String(st.totalRooms ?? '—');
  $<HTMLElement>('#stat-live').textContent = String(st.liveRooms ?? '—');
  $<HTMLElement>('#stat-peers').textContent = String(st.livePeers ?? '—');
  const emailStat = $<HTMLElement>('#stat-email');
  const provider = cfg.emailProvider === 'smtp' ? 'SMTP' : cfg.emailProvider === 'resend' ? 'Resend' : '';
  emailStat.textContent = t(provider ? 'admin.stat.email.on' : 'admin.stat.email.off');
  emailStat.classList.toggle('is-warn', !provider);

  $<HTMLDivElement>('#dash-config').innerHTML = `
    <div class="config-row"><span class="k">${t('admin.cfg.email')}</span><span>${esc(cfg.email ?? '')}</span></div>
    <div class="config-row"><span class="k">${t('admin.cfg.domains')}</span><span>${esc((cfg.allowedDomains ?? []).join(', ') || t('owner.noDomains'))}</span></div>
    ${provider ? `<div class="config-row"><span class="k">${t('admin.cfg.from')}</span><span>${esc(cfg.fromEmail ?? '')}</span></div>` : ''}
    <div class="config-row"><span class="k">${t('admin.stat.email')}</span>${chip(!!provider, provider || t('admin.stat.email.off'))}</div>
    <div class="config-row"><span class="k">Google Drive</span>${cfg.driveMode === 'oauth' ? chip(true, t('admin.drive.on.oauth')) : cfg.driveMode === 'service-account' ? chip(true, t('admin.drive.on.sa')) : `<span class="idle-badge">${t(cfg.driveMode === 'locked' ? (cfg.driveSource === 'environment' ? 'drive.legacyLocked' : 'admin.drive.locked') : cfg.oauthReady ? 'drive.ready' : 'admin.drive.off')}</span>`}</div>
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

function sessionExpired() {
  ++dashboardVersion;
  show('login-view');
  showError('#login-error', t('ai.unauthorized'));
}
const ai = initAi(fmtDateTime, sessionExpired);
const gw = initSummaryGateway(sessionExpired, t);
let auditRequest = 0;
const library = initRecordingLibrary(formatSize, fmtDateTime, rows => {
  lastRecordings = rows;
}, async () => {
  const request = ++auditRequest, version = dashboardVersion;
  const privacy = await api<{ downloads?: typeof downloads }>('/api/admin/privacy');
  if (request !== auditRequest || version !== dashboardVersion || privacyBusy) return;
  if (!Array.isArray(privacy?.downloads)) throw new Error('Missing audit');
  downloads = privacy.downloads;
  renderDashboard();
}, ai);

function renderRecordings(recordings: any[]): void {
  library.render(recordings);
}

function renderRooms(rooms: RoomRecord[]): void {
  const el = $<HTMLDivElement>('#dash-rooms');
  $('#dash-copy-result').textContent = '';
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
        <div class="admin-room-info">
          <span class="r-name">${esc(r.name)}</span>
          <span class="r-code">${esc(r.inviteCode)}</span>
          <span class="r-host">${esc(r.hostEmail)}</span>
          ${status}
          <span class="r-host">${fmtDateTime(r.createdAt)}</span>
        </div>
        <div class="room-actions">
          <button data-copy="${esc(r.inviteCode)}">${t('admin.copy')}</button>
          ${typeof r.scheduledAt === 'number' ? `<button data-reminder="${esc(r.roomId)}" data-reminder-name="${esc(r.name)}" data-reminder-enabled="${r.reminder?.enabled ? '1' : '0'}" data-reminder-lead="${r.reminder?.leadMinutes ?? 15}" data-reminder-host="${esc(r.hostEmail ?? '')}">${t('remind.button')}</button>` : ''}
          <button data-documents="${esc(r.roomId)}" data-documents-name="${esc(r.name)}">${t('docs.button')}</button>
          <button data-template="${esc(r.roomId)}" data-template-name="${esc(r.name)}">${t('tpl.save')}</button>
          <button data-attendance="${esc(r.roomId)}" data-attendance-name="${esc(r.name)}">${t('attend.button')}</button>
          <button class="close" data-close="${esc(r.roomId)}">${t('admin.close')}</button>
        </div>
      </div>`;
    })
    .join('');
  el.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      const code = b.dataset.copy!;
      const copied = await copyCode(code, navigator.clipboard);
      if (b.isConnected) $('#dash-copy-result').textContent = t(copied ? 'invite.copied' : 'invite.copyFailed');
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
  cfgDomains.input.value = (cfg.allowedDomains ?? []).join(', ');
  $<HTMLElement>('#config-edit-form').classList.remove('hidden');
  $<HTMLButtonElement>('#config-edit').classList.add('hidden');
  $<HTMLElement>('#config-status').textContent = '';
}

async function configSave(): Promise<void> {
  const status = $<HTMLElement>('#config-status');
  status.textContent = '';
  if (!checkFields(cfgDomains)) return;
  const domains = splitDomains(cfgDomains.input.value);
  try {
    const r = await api<{ ok?: boolean; error?: string }>('/api/admin/config', {
      method: 'PUT',
      body: {
        allowedDomains: domains,
      },
    });
    if (r.error === 'invalid-allowed-domains') {
      cfgDomains.show('field.domains');
      cfgDomains.input.focus();
      return;
    }
    if (r.error) {
      status.textContent = t('api.fallback', { code: r.error });
      return;
    }
    if (!r.ok) return void (status.textContent = t('admin.config.failed'));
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

// ---- bindings -------------------------------------------------------------

$<HTMLButtonElement>('#login-send').addEventListener('click', () => void loginSend());
$<HTMLButtonElement>('#login-verify').addEventListener('click', () => void loginVerify());
$<HTMLInputElement>('#login-otp').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void loginVerify();
});
$<HTMLButtonElement>('#dash-refresh').addEventListener('click', () => void loadDashboard());
$<HTMLButtonElement>('#config-edit').addEventListener('click', configEdit);
$<HTMLButtonElement>('#config-save').addEventListener('click', () => void configSave());
$<HTMLButtonElement>('#config-cancel').addEventListener('click', configCancel);
bindLogout($('#dash-logout'), '/admin');
window.addEventListener('pagehide', protection.clear);
window.addEventListener('pageshow', event => {
  if (event.persisted && !$('#dash-view').classList.contains('hidden')) {
    departments.show();
    void protection.show();
  }
});

// Re-render the dashboard when the language changes.
document.addEventListener('openroom:mail-changed', () => {
  const version = dashboardVersion;
  void api('/api/admin/config').then(cfg => {
    if (version !== dashboardVersion || !cfg.email) return;
    lastCfg = cfg;
    renderDashboard();
  }).catch(() => showError('#config-status', t('admin.err.unreachable')));
});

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
