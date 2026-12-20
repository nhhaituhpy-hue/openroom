import { initDriveFolder, validFolder, type Folder } from './drive-folder';
import { api } from './api';
import { fieldFeedback } from './fieldFeedback';
import { t } from './i18n';
import './drive-settings.css';

type DriveState = {
  driveRevision: string;
  driveMode: 'oauth' | 'service-account' | 'none' | 'locked';
  driveSource: 'environment' | 'portal' | 'locked';
  driveClientId: string;
  driveFolderId: string;
  driveRoot?: Folder;
  oauthReady: boolean;
  hasServiceAccount: boolean;
};
const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;

export function initDriveSettings(update: (state: DriveState) => void) {
  const box = el('drive-settings') as HTMLDetailsElement;
  const form = el('drive-form') as HTMLFormElement;
  const redirect = `${location.origin}/api/drive/oauth-callback`;
  el('drive-redirect-uri').textContent = redirect;
  let cfg: DriveState | undefined;
  let service = false, busy = false, version = 0;
  let message = '';
  const id = fieldFeedback('drive-client-id', v => /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(v) ? '' : 'drive.invalidId');
  const secret = fieldFeedback('drive-client-secret', v => /^[A-Za-z0-9_-]{8,512}$/.test(v) ? '' : 'drive.invalidSecret');
  const account = fieldFeedback('drive-service-account', v => {
    if (!v && cfg?.hasServiceAccount) return '';
    try {
      const a = JSON.parse(v);
      if (a?.type === 'service_account' && typeof a.client_email === 'string' &&
          a.client_email.endsWith('.gserviceaccount.com') && typeof a.private_key === 'string' &&
          a.private_key.startsWith('-----BEGIN PRIVATE KEY-----')) return '';
    } catch { /* Never display or log private JSON. */ }
    return 'drive.invalidJson';
  });
  const folder = fieldFeedback('cfg-drive-folder', v => /^[a-zA-Z0-9_-]{1,256}$/.test(v) ? '' : 'drive.invalidFolder');
  const fields = [id, secret, account, folder];
  const connected = () => cfg?.driveMode === 'oauth';
  const locked = () => !cfg || cfg.driveMode === 'locked';
  const legacyLocked = () => cfg?.driveMode === 'locked' && cfg.driveSource === 'environment';
  const destination = initDriveFolder(body => {
    if (!connected()) return;
    void action(async () => {
      const checkpoint = version;
      const result = await api('/api/admin/drive/folder', {
        method: 'PUT', body: { driveRevision: cfg?.driveRevision, ...body },
      }).catch(() => null);
      if (checkpoint !== version) return;
      if (result?.ok !== true || !validFolder(result.driveRoot) || result.driveMode !== 'oauth' ||
          typeof result.driveRevision !== 'string' || !result.driveRevision) {
        destination.fail(result?.error);
        return;
      }
      load(result);
      update(result);
      destination.saved();
    }, true);
  });
  function feedback(key: string) {
    message = key;
    el('drive-status').textContent = key ? t(key) : '';
  }
  function render() {
    destination.render(connected(), busy, cfg?.driveRoot);
    const disabled = busy || locked() || connected();
    const ready = !!cfg?.oauthReady;
    const changed = id.input.value.trim() !== cfg?.driveClientId || !!secret.input.value;
    button('drive-oauth-tab').setAttribute('aria-pressed', String(!service));
    button('drive-service-tab').setAttribute('aria-pressed', String(service));
    el('drive-service').hidden = !service;
    el('drive-oauth').hidden = service;
    for (const f of fields) f.input.disabled = disabled;
    button('drive-save').disabled = disabled || (!service && ready && !changed);
    button('drive-save').hidden = connected();
    button('drive-service-tab').disabled = button('drive-oauth-tab').disabled = busy || connected() || locked();
    button('drive-connect').hidden = service || connected();
    button('drive-connect').disabled = busy || !ready || changed || locked();
    button('drive-connect').className = ready && !changed ? 'primary' : 'tonal';
    button('drive-save').className = !service && ready && !changed ? 'ghost' : 'primary';
    button('drive-disconnect').hidden = !connected() && !legacyLocked();
    button('drive-disable').hidden = !cfg || locked() || connected() || !(ready || cfg.hasServiceAccount);
    for (const key of ['drive-copy','drive-disconnect','drive-disable','drive-cancel']) button(key).disabled = busy;
    const notes = [];
    if (locked()) notes.push(t(legacyLocked() ? 'drive.legacyLocked' : 'admin.drive.locked'));
    else if (connected()) notes.push(t('drive.connected'));
    else if (service && cfg?.hasServiceAccount) notes.push(t('drive.reuse'));
    else if (!service && ready) notes.push(t('drive.savedSecret'));
    if (cfg?.driveSource === 'environment' && (cfg.hasServiceAccount || ready)) notes.push(t('drive.env'));
    el('drive-state').textContent = notes.join(' ');
    feedback(message);
  }
  function reset() {
    destination.reset(connected() ? cfg?.driveRevision : undefined);
    for (const f of fields) f.show('');
    id.input.value = cfg?.driveClientId ?? '';
    folder.input.value = cfg?.driveFolderId ?? '';
    secret.input.value = account.input.value = '';
    feedback('');
    render();
  }
  function clear() {
    version++;
    busy = false;
    cfg = undefined;
    box.open = false;
    reset();
  }
  function load(state: DriveState) {
    version++;
    busy = false;
    cfg = state;
    service = state.driveMode === 'service-account' || (!state.oauthReady && state.hasServiceAccount);
    reset();
    const url = new URL(location.href);
    const result = url.searchParams.get('drive');
    if (result === 'ok' || result === 'error') {
      url.searchParams.delete('drive');
      history.replaceState(null, '', url);
      box.open = true;
      feedback(result === 'ok' && connected() ? 'admin.drive.on.oauth' : 'drive.oauthFailed');
      box.scrollIntoView({ block: 'start' });
    }
  }
  async function action(work: () => Promise<void>, folderWrite = false) {
    if (busy || !cfg) return;
    const checkpoint = version;
    busy = true;
    feedback(folderWrite ? '' : 'drive.busy');
    render();
    try { await work(); }
    catch { if (checkpoint === version) feedback('drive.failed'); }
    finally { if (checkpoint === version) { busy = false; render(); } }
  }
  async function save(body: Record<string,string>) {
    const checkpoint = version;
    const r = await api('/api/admin/drive/settings', {
      method: 'PUT', body: { ...body, driveRevision: cfg?.driveRevision },
    });
    if (checkpoint !== version) return;
    if (!r.ok) {
      if (r.error === 'stale-drive') return feedback('drive.stale');
      const errors = new Map([
        ['invalid-client-id', [id,'drive.invalidId'] as const], ['invalid-client-secret', [secret,'drive.invalidSecret'] as const],
        ['invalid-folder-id', [folder,'drive.invalidFolder'] as const], ['invalid-service-account',[account,'drive.invalidJson'] as const],
      ]);
      const invalid = errors.get(r.error);
      if (invalid) {
        invalid[0].show(invalid[1]);
        invalid[0].input.disabled = false;
        invalid[0].input.focus();
      }
      feedback(r.error === 'disconnect-first' ? 'drive.connected' : 'drive.failed');
      return;
    }
    load(r);
    update(r);
    feedback(body.mode === 'off' ? 'drive.disabled' : service ? 'drive.serviceSaved' : 'drive.saved');
    if (body.mode === 'oauth') button('drive-connect').focus();
  }
  form.onsubmit = event => {
    event.preventDefault();
    if (button('drive-save').disabled) return;
    const invalid = (service ? [account,folder] : [id,secret]).filter(f => !f.check());
    if (invalid.length) { invalid[0].input.focus(); return; }
    if (((cfg?.driveMode === 'service-account' && !service) || (cfg?.oauthReady && service)) && !confirm(t('drive.replace'))) return;
    const json = account.input.value.trim();
    const payload: Record<string, string> = service ? { mode: 'service-account', folderId: folder.input.value.trim(), ...(json ? {serviceAccount:json} : {}) }
      : { mode: 'oauth', clientId: id.input.value.trim(), clientSecret: secret.input.value.trim() };
    void action(() => save(payload));
  };
  button('drive-oauth-tab').onclick = () => { if (service) { service = false; reset(); } };
  button('drive-service-tab').onclick = () => { if (!service) { service = true; reset(); } };
  button('drive-cancel').onclick = () => { reset(); box.open = false; box.querySelector('summary')?.focus(); };
  button('drive-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(redirect); feedback('drive.copied'); }
    catch { feedback('drive.manual'); }
  };
  button('drive-connect').onclick = () => void action(async () => {
    const checkpoint = version;
    const r = await api(`/api/admin/drive/oauth-url?redirectUri=${encodeURIComponent(redirect)}`);
    if (checkpoint !== version) return;
    if (!r.url || !r.url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')) return feedback('drive.oauthFailed');
    location.assign(r.url);
  });
  button('drive-disconnect').onclick = () => {
    const recover = legacyLocked();
    if (!connected() && !recover) return;
    const fallback = cfg?.hasServiceAccount && cfg.driveFolderId ? ' ' + t('drive.fallback') : '';
    if (!confirm(recover ? t('drive.legacyConfirm') : t('drive.disconnectConfirm') + fallback)) return;
    void action(async () => {
      const checkpoint = version;
      const result = await api('/api/admin/drive/oauth', {
        method: 'DELETE', body: { driveRevision: cfg?.driveRevision, ...(recover ? { confirmLegacy: true } : {}) },
      });
      if (checkpoint !== version) return;
      if (!result.ok) return feedback(result.error === 'stale-drive' ? 'drive.stale' : 'drive.failed');
      const state = await api('/api/admin/config');
      if (checkpoint !== version) return;
      if (!state.email) return clear();
      load(state); update(state); feedback(recover ? 'drive.legacyRemoved' : 'drive.disconnected');
    });
  };
  button('drive-disable').onclick = () => {
    if (confirm(t('drive.offConfirm'))) void action(() => save({mode:'off'}));
  };
  form.addEventListener('input', () => { feedback(''); render(); });
  box.addEventListener('toggle', () => { if (!box.open) reset(); });
  window.addEventListener('pagehide', () => { secret.input.value = account.input.value = ''; });
  document.addEventListener('openroom:lang', render);
  return { load, clear };
}
