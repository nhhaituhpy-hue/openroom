import { t } from './i18n';
import { confirmedPolicy, storageRequest, validStorage, type PolicyRequest, type StorageState } from './storage-policy-model';
import './storage-policy.css';

export function initStoragePolicy() {
  const el = <T extends HTMLElement>(id: string) => document.getElementById(`storage-${id}`) as T;
  const form = el<HTMLFormElement>('policy');
  const mode = el<HTMLSelectElement>('mode');
  const days = el<HTMLSelectElement>('days');
  const dialog = el<HTMLDialogElement>('confirm');
  const accept = el<HTMLButtonElement>('accept');
  const cancel = el<HTMLButtonElement>('keep');
  const save = el<HTMLButtonElement>('save');
  let state: StorageState | undefined;
  let pending: PolicyRequest | null = null;
  let epoch = 0, busy = false, note = '';
  function render() {
    form.hidden = !state;
    if (!state) return;
    const temporary = mode.value === 'temporary';
    for (const opt of mode.options) opt.disabled = !state.driveConnected && opt.value !== 'server';
    mode.disabled = busy;
    el('mode-text').textContent = mode.selectedOptions[0]?.textContent ?? '';
    el('window').hidden = !temporary;
    days.disabled = busy || !temporary;
    const saved = state.storagePolicy;
    save.disabled = busy || !storageRequest(state, mode.value, days.value) ||
      (saved.mode === mode.value && (!temporary || saved.days === Number(days.value)));
    const help = t(`storage.${mode.value}Help`,{days:days.value});
    el('description').textContent = !state.driveConnected ? t('storage.offline') : help;
    el('warning').textContent = `${help} ${t('storage.risk')}`;
    accept.disabled = cancel.disabled = busy;
    const text = note ? t(note) : '';
    el('note').textContent = dialog.open ? '' : text;
    el('error').textContent = dialog.open ? text : '';
  }
  function clear() {
    ++epoch;
    state = undefined;
    busy = false;
    pending = null;
    note = '';
    if (dialog.open) dialog.close();
    render();
  }
  function load(value: unknown) {
    clear();
    if (!validStorage(value as StorageState)) return;
    state = value as StorageState;
    mode.value = state.storagePolicy.mode;
    days.value = String(state.storagePolicy.days);
    render();
  }
  async function submit(request: PolicyRequest) {
    if (!state || busy || request.storageRevision !== state.storageRevision || request.driveRevision !== state.driveRevision) return;
    const version = epoch;
    busy = true;
    note = 'storage.busy';
    render();
    try {
      const response = await fetch('/api/admin/recording-policy', {
        method:'PUT', redirect:'error', credentials:'same-origin',
        headers:{'X-OpenRoom':'1','content-type':'application/json'},body:JSON.stringify(request),
      });
      const result = await response.json();
      if (version !== epoch) return;
      if (!response.ok || !confirmedPolicy(request,result)) {
        note = result?.error === 'stale-policy' || result?.error === 'stale-drive' ? 'storage.stale' :
          result?.error === 'drive-required' ? 'storage.offline' : result?.error === 'invalid-policy' ? 'storage.invalid' : 'storage.failed';
        return;
      }
      load(result);
      note = 'storage.saved';
      render();
      mode.focus();
    } catch { if (version === epoch) note = 'storage.failed'; }
    finally { if (epoch === version) { busy = false; render(); } }
  }
  mode.onchange = days.onchange = () => { note = ''; render(); };
  form.onsubmit = event => {
    event.preventDefault();
    if (busy || save.disabled || dialog.open) return;
    const req = storageRequest(state,mode.value,days.value);
    if (!req) { note = 'storage.invalid'; render(); return; }
    if (req.mode === 'drive' || req.mode === 'temporary') {
      pending = req;
      note = '';
      render();
      dialog.showModal();
    } else void submit(req);
  };
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => { if (!dialog.open) { pending = null; render(); } };
  cancel.onclick = () => { if (!busy) dialog.close(); };
  accept.onclick = () => { if (pending && dialog.open) void submit(pending); };
  document.addEventListener('openroom:lang',render);
  return { load, clear };
}
