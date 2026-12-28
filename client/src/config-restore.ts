// RP-55: restore configuration from a backup package. The administrator picks
// the file, previews the changes, then restores; the previous configuration is
// kept so the last restore can be undone.
import { t } from './i18n';
import { describeValue, readPreview, type RestorePreview } from './config-restore-model';

export function initConfigRestore() {
  const found = document.getElementById('config-restore');
  if (!found) return;
  const section = found;
  const file = document.getElementById('config-restore-file') as HTMLInputElement | null;
  const preview = document.getElementById('config-restore-preview') as HTMLButtonElement | null;
  const status = document.getElementById('config-restore-status')!;
  const changes = document.getElementById('config-restore-changes')!;
  const skippedList = document.getElementById('config-restore-skipped')!;
  const apply = document.getElementById('config-restore-apply') as HTMLButtonElement | null;
  const undo = document.getElementById('config-restore-undo') as HTMLButtonElement | null;
  const result = document.getElementById('config-restore-result')!;
  if (!file || !preview || !apply || !undo) return;
  const fileEl: HTMLInputElement = file;
  const previewEl: HTMLButtonElement = preview;
  const applyEl: HTMLButtonElement = apply;
  const undoEl: HTMLButtonElement = undo;
  let pkg: unknown = null;
  let last: RestorePreview | null = null;
  let busy = false;

  function sync() {
    applyEl.disabled = busy || !last || !last.ok || last.changes.length === 0;
    previewEl.disabled = busy || !fileEl.files?.length;
    undoEl.disabled = busy || undoEl.dataset.available !== '1';
  }

  async function undoState() {
    try {
      const response = await fetch('/api/admin/config-restore', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' } });
      const data = response.ok ? await response.json().catch(() => null) : null;
      undoEl.dataset.available = data?.available === true ? '1' : '0';
    } catch { undoEl.dataset.available = '0'; }
    sync();
  }

  function render(view: RestorePreview) {
    changes.replaceChildren();
    skippedList.replaceChildren();
    result.textContent = '';
    if (!view.ok) {
      status.textContent = t(view.error === 'unsupported' ? 'restore.unsupported' : 'restore.invalid');
      sync();
      return;
    }
    status.textContent = view.changes.length
      ? t('restore.changesFound', { count: String(view.changes.length), at: view.exportedAt.slice(0, 10) })
      : t('restore.noChanges', { at: view.exportedAt.slice(0, 10) });
    for (const change of view.changes) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = change.key;
      li.append(code, document.createTextNode(` — ${change.note} `));
      const before = document.createElement('span');
      before.textContent = `${t('restore.before')}: ${describeValue(change.before)}`;
      const after = document.createElement('span');
      after.textContent = `${t('restore.after')}: ${describeValue(change.after)}`;
      li.append(before, document.createTextNode(' → '), after);
      changes.append(li);
    }
    for (const item of view.skipped) {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = item.key;
      li.append(code, document.createTextNode(` — ${t(item.reason === 'drive-required' ? 'restore.skipDrive' : item.reason === 'name-exists' ? 'restore.skipName' : 'restore.skipManual')}`));
      skippedList.append(li);
    }
    sync();
  }

  async function readFile() {
    const chosen = fileEl.files?.[0];
    if (!chosen) return;
    try {
      const text = await chosen.text();
      pkg = JSON.parse(text);
    } catch { pkg = null; }
  }

  fileEl.addEventListener('change', () => {
    last = null;
    status.textContent = '';
    changes.replaceChildren();
    skippedList.replaceChildren();
    result.textContent = '';
    void readFile().then(sync);
  });

  previewEl.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    sync();
    try {
      if (pkg === null) await readFile();
      const response = await fetch('/api/admin/config-restore', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }, body: JSON.stringify({ package: pkg }),
      });
      last = readPreview(await response.json().catch(() => null));
    } catch { last = { ok: false, error: 'invalid' }; }
    busy = false;
    render(last);
  });

  applyEl.addEventListener('click', async () => {
    if (busy || !last || !last.ok || !last.changes.length) return;
    busy = true;
    sync();
    try {
      const response = await fetch('/api/admin/config-restore', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }, body: JSON.stringify({ package: pkg, apply: true }),
      });
      const data = await response.json().catch(() => null);
      result.textContent = data?.ok === true
        ? (data.applied ? t('restore.applied', { count: String(data.changes?.length ?? 0) }) : t('restore.nothingApplied'))
        : t(data?.error === 'unsupported' ? 'restore.unsupported' : 'restore.failed');
      if (data?.ok === true) { last = null; fileEl.value = ''; pkg = null; changes.replaceChildren(); skippedList.replaceChildren(); status.textContent = ''; }
    } catch { result.textContent = t('restore.failed'); }
    busy = false;
    await undoState();
  });

  undoEl.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    sync();
    try {
      const response = await fetch('/api/admin/config-restore/undo', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }, body: '{}',
      });
      const data = await response.json().catch(() => null);
      result.textContent = data?.ok === true ? t('restore.undone', { count: String(data.changes?.length ?? 0) }) : t('restore.undoFailed');
    } catch { result.textContent = t('restore.undoFailed'); }
    busy = false;
    await undoState();
  });

  undoEl.dataset.available = '0';
  status.textContent = '';
  sync();
  void undoState();
  return { show() { section.hidden = false; } };
}
