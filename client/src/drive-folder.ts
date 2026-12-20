import { fieldFeedback } from './fieldFeedback';
import { api } from './api';
import { t } from './i18n';

export type Folder = { id: string; name: string };
type Destination = { mode: 'default' } | { mode: 'existing'; id: string } | { mode: 'create'; name: string };
const el = (id: string) => document.getElementById(`drive-folder-${id}`)!;
const button = (id: string) => el(id) as HTMLButtonElement;

const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,256}$/.test(id) && id !== 'root';
export function validFolder(folder: Partial<Folder> | undefined): folder is Folder {
  return validId(folder?.id) && typeof folder?.name === 'string' && !!folder.name;
}

function folderId(value: string) {
  const link = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]{1,256})\/?(?:[?#].*)?$/i;
  const id = link.exec(value)?.[1] ?? value;
  return validId(id) ? id : '';
}

function failure(error: string) {
  if (error === 'folder-unavailable') return 'drive.folder.denied';
  if (error === 'invalid-folder-name') return 'drive.folder.invalidName';
  if (error === 'invalid-folder-id') return 'drive.folder.invalidId';
  if (error === 'stale-drive') return 'drive.stale';
  if (error === 'unauthorized') return 'drive.folder.unauthorized';
  return 'drive.folder.unavailable';
}

export function initDriveFolder(save: (body: Destination) => void) {
  const form = el('form') as HTMLFormElement;
  const manual = fieldFeedback('drive-folder-id', value => folderId(value) ? '' : 'drive.folder.invalidId');
  const name = fieldFeedback('drive-folder-name', value =>
    value && value.length <= 100 && !/[\p{Cc}\/\\\u2028\u2029]/u.test(value) && !/^\.{1,2}$/.test(value)
      ? '' : 'drive.folder.invalidName');
  const editor = el('editor');
  const choice = el('choice') as HTMLSelectElement;
  const list = el('list') as HTMLOptGroupElement;
  const more = button('more');
  let revision: string | undefined;
  let generation = 0, busy = false;
  let message = '', pageToken = '', listError = '', loading = false;

  function feedback(key: string) {
    message = key;
    el('status').textContent = key ? t(key) : '';
  }
  function renderEditor() {
    button('change').setAttribute('aria-expanded', String(!editor.hidden));
    button('default').disabled = button('change').disabled = busy || !editor.hidden;
    el('choice-text').textContent = choice.selectedOptions[0]?.textContent ?? '';
    el('create').hidden = choice.value !== 'create';
    name.input.disabled = busy || el('create').hidden;
    el('manual').hidden = choice.value !== 'manual';
    manual.input.disabled = busy || el('manual').hidden;
    button('cancel').disabled = choice.disabled = busy;
    button('save').disabled = busy || !choice.value;
    list.label = t('drive.folder.writable');
    list.hidden = !list.children.length;
    more.hidden = !pageToken && !listError;
    more.disabled = busy || loading;
    more.textContent = t(listError ? 'drive.folder.retry' : 'drive.folder.more');
    const key = loading ? 'drive.folder.loading' : listError || (list.hidden && !pageToken ? 'drive.folder.empty' : '');
    el('list-status').textContent = key ? t(key) : '';
  }
  function render(connected: boolean, pending: boolean, root?: Folder) {
    busy = pending;
    form.hidden = !connected;
    el('current').textContent = connected ? root?.name ?? 'OpenRoom' : '';
    el('auto').textContent = connected && !root ? t('drive.folder.auto') : '';
    const link = el('open') as HTMLAnchorElement;
    link.hidden = !connected || !validFolder(root);
    if (!link.hidden && root) link.href = `https://drive.google.com/drive/folders/${root.id}`;
    else link.removeAttribute('href');
    button('default').hidden = !connected || !!root;
    renderEditor();
    feedback(message);
  }
  function reset(nextRevision?: string) {
    generation++;
    revision = nextRevision;
    editor.hidden = true;
    pageToken = listError = choice.value = '';
    loading = false;
    list.replaceChildren();
    manual.input.value = name.input.value = '';
    name.show('');
    manual.show('');
    feedback('');
  }
  async function loadPage() {
    if (!revision || loading || busy || editor.hidden) return;
    const checkpoint = generation;
    const query = new URLSearchParams({ driveRevision: revision });
    if (pageToken) query.set('pageToken', pageToken);
    loading = true;
    renderEditor();
    const result = await api(`/api/admin/drive/folders?${query}`).catch(() => null);
    if (checkpoint !== generation) return;
    loading = false;
    if (result?.ok !== true || !Array.isArray(result.folders) || !result.folders.every(validFolder) ||
        (result.nextPageToken !== undefined && typeof result.nextPageToken !== 'string')) {
      listError = failure(result?.error);
    } else {
      listError = '';
      for (const folder of result.folders as Folder[]) {
        const option = document.createElement('option');
        option.value = `folder:${folder.id}`;
        option.textContent = `${folder.name} · ${folder.id}`;
        list.append(option);
      }
      pageToken = result.nextPageToken ?? '';
    }
    renderEditor();
  }
  button('change').onclick = () => {
    if (busy || !revision || !editor.hidden) return;
    feedback('');
    editor.hidden = false;
    void loadPage();
    choice.focus();
  };
  more.onclick = loadPage;
  button('cancel').onclick = () => {
    reset(revision);
    renderEditor();
    button('change').focus();
  };
  choice.onchange = () => {
    manual.show('');
    name.show('');
    feedback('');
    renderEditor();
  };
  form.oninput = () => feedback('');
  button('default').onclick = () => {
    if (button('default').disabled || button('default').hidden) return;
    feedback('drive.busy');
    save({ mode: 'default' });
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!revision || busy || editor.hidden || !choice.value) return;
    feedback('');
    let destination: Destination;
    if (choice.value === 'manual') {
      if (!manual.check()) return manual.input.focus();
      destination = { mode: 'existing', id: folderId(manual.input.value.trim()) };
    } else if (choice.value === 'create') {
      if (!name.check()) return name.input.focus();
      destination = { mode: 'create', name: name.input.value.trim() };
    } else if (choice.value === 'default') destination = { mode: 'default' };
    else if (choice.value.startsWith('folder:')) destination = { mode: 'existing', id: choice.value.slice('folder:'.length) };
    else return;
    feedback('drive.busy');
    save(destination);
  };
  function fail(error: string) {
    const field = choice.value === 'manual' && (error === 'invalid-folder-id' || error === 'folder-unavailable') ? manual
      : choice.value === 'create' && error === 'invalid-folder-name' ? name : null;
    if (!field) return feedback(failure(error));
    field.show(failure(error));
    field.input.disabled = false;
    field.input.focus();
    feedback('');
  }
  function saved() {
    feedback('drive.folder.saved');
    el('open').focus();
  }
  return { render, reset, fail, saved };
}
