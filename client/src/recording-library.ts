import { api } from './api';
import { t, lang as getLang } from './i18n';
import { icon } from './icons';
import { copy, type Message } from './recording-library-copy';
import {
  changeRecording, createPlayer, groupRecordings, libraryPage, local, missingParts, readPart, removal,
  start, status, statuses, storage, validDriveId, validLibrary, type Group, type Playback, type Recording, type Removal,
} from './recording-library-model';
import './recording-library.css';

const el = (id: string) => document.getElementById(`library-${id}`)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const field = (id: string) => el(id) as HTMLInputElement | HTMLSelectElement;
const playable = (r: Recording) => local(r) || validDriveId(r.driveId);
const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}
function action(key: Message, run: () => void, symbol = '', style = 'ghost') {
  const control = node('button', copy(key), style);
  control.type = 'button';
  control.dataset.action = key;
  if (symbol) control.insertAdjacentHTML('afterbegin', icon(symbol, 16));
  control.onclick = run;
  return control;
}
function driveLink(id: string, folder = false) {
  const link = node('a', folder ? t('drive.folder.open') : copy('open'));
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.href = `https://drive.google.com/${folder ? `drive/folders/${id}` : `file/d/${id}/view`}`;
  return link;
}

export function initRecordingLibrary(size: (bytes: number) => string, date: (ts: number) => string,
  saveRows: (rows: Recording[]) => void, refreshAudit: () => Promise<void>,
  summaries?: { button(group: Group): HTMLButtonElement; clear(): void;
    setSeek?(fn: (group: Group, index: number, offsetMs: number) => void): void }) {
  const root = document.getElementById('dash-recordings')!;
  const dash = document.getElementById('dash-view')!;
  const dialog = el('dialog') as HTMLDialogElement;
  const video = el('video') as HTMLVideoElement;
  let rows: Recording[] = [], groups: Group[] = [];
  let page = 1, revision = 0, busy = false, stale = false;
  let language = '', notice: Message | undefined, error: Message | undefined;
  let selected: { row: Recording; action: Removal } | undefined;
  let playback: Playback | undefined, origin: HTMLElement | undefined;
  let download: AbortController | undefined;
  let poll: number | undefined;
  const player = createPlayer(video, renderPlayer, read);

  // RP-43: open a recording at the exact part and offset a minutes entry names.
  summaries?.setSeek?.((group, index, offsetMs) => {
    dialog.close();
    void player.play(group, index).then(() => {
      const apply = () => {
        try { video.currentTime = Math.max(0, offsetMs / 1000); } catch { /* seek is best effort */ }
      };
      if (video.readyState >= 1) apply();
      else video.addEventListener('loadedmetadata', apply, { once: true });
      video.focus({ preventScroll: true });
    });
  });

  function feedback(info?: Message, failure?: Message) {
    notice = info;
    error = failure;
    el('notice').textContent = info ? copy(info) : '';
    el('error').textContent = failure ? copy(failure) : '';
  }
  function labels() {
    const previous = language ? ['search', 'date', 'status'].map(id => field(id).value) : ['', '', ''];
    language = getLang();
    el('title').textContent = copy('title');
    el('filters').innerHTML = `
      <div><label for="library-search">${copy('search')}</label>
        <input type="search" id="library-search" autocomplete="off" spellcheck="false" aria-describedby="library-search-example">
        <small id="library-search-example" class="field-example">${copy('searchExample')}</small></div>
      <div><label for="library-date">${copy('date')}</label>
        <input type="date" id="library-date" aria-describedby="library-date-example">
        <small id="library-date-example" class="field-example">${copy('dateExample')}</small></div>
      <div><label for="library-status">${copy('status')}</label>
        <div class="wrapping-select">
          <select id="library-status" aria-describedby="library-status-example">
            <option value="">${copy('all')}</option>${statuses.map(s => `<option value="${s}">${copy(s)}</option>`).join('')}
          </select>
          <span id="library-status-text" aria-hidden="true"></span>
        </div>
        <small id="library-status-example" class="field-example">${copy('statusExample')}</small></div>`;
    [field('search').value, field('date').value, field('status').value] = previous;
    el('filters').oninput = () => list(1);
    el('reset').textContent = copy('reset');
    el('prev').textContent = copy('previous');
    el('next').textContent = copy('next');
    el('prev-part').textContent = copy('before');
    el('next-part').textContent = copy('after');
    el('replay').textContent = copy('again');
    feedback(notice, error);
    if (dialog.open) describeRemoval();
  }

  function renderPlayer(state?: Playback) {
    playback = state;
    el('player').hidden = !state;
    el('playing').textContent = el('play-status').textContent = '';
    if (!state) return;
    const { group, index, phase } = state;
    const part = group.parts[index];
    el('playing').textContent = `${part.roomName} · ${copy('part')} ${part.part ?? index + 1} · ${part.fileName}`;
    el('play-status').textContent = phase === 'ready' ? '' : copy(phase === 'failed' ? 'playbackError' : phase);
    button('prev-part').disabled = !index;
    button('next-part').disabled = index === group.parts.length - 1;
    button('replay').hidden = phase !== 'failed';
  }
  function play(group: Group, index: number, trigger: HTMLElement) {
    origin = trigger;
    void player.play(group, index);
    video.focus({ preventScroll: true });
    // The sticky admin bar can wrap to a second row on narrow screens.
    const bar = dash.querySelector<HTMLElement>('.home-topbar');
    const panel = el('player');
    panel.style.setProperty('--library-bar', `${bar?.offsetHeight ?? 0}px`);
    panel.scrollIntoView({ block: 'start' });
  }
  button('close').onclick = () => {
    player.stop();
    (origin?.isConnected ? origin : field('search')).focus();
    origin = undefined;
  };
  button('prev-part').onclick = () => void player.move(-1);
  button('next-part').onclick = () => void player.move(1);
  button('replay').onclick = () => void player.move(0);

  function partRow(group: Group, r: Recording, i: number) {
    const row = node('li', '', 'library-part');
    const detail = node('div', '', 'library-detail');
    const meta = [`${copy('part')} ${r.part ?? i + 1}`, date(start(r)), size(r.size)];
    if (r.durationMs != null) meta.push(duration(r.durationMs));
    detail.append(node('strong', meta.join(' · ')), node('span', r.fileName));
    const badge = node('span', copy(playable(r) ? status(r) : 'noSource'), 'library-badge');
    badge.dataset.sync = playable(r) ? status(r) : 'failed';
    detail.append(badge);
    if (local(r) && r.cleanupAt) detail.append(node('small', `${copy('cleanup')} ${date(r.cleanupAt)}`));
    const actions = node('div', '', 'library-actions');
    if (playable(r)) {
      const startPart = action('play', () => play(group, i, startPart), 'play', 'tonal');
      actions.append(startPart);
    }
    if (local(r)) actions.append(action('download', () => void save(r, false), 'download'));
    if (validDriveId(r.driveId)) {
      actions.append(action('driveDownload', () => void save(r, true), 'download'), driveLink(r.driveId));
    }
    if (r.retryable === true) actions.append(action('retry', () => void change(r, 'retry'), 'refresh-cw'));
    const scope = removal(r);
    if (scope) actions.append(action(scope, () => confirmRemoval(r, scope), 'trash-2', 'ghost danger'));
    row.append(detail, actions);
    return row;
  }
  function session(group: Group, expanded: boolean) {
    const { parts, key } = group;
    const first = parts[0];
    const details = node('details', '', 'library-session');
    details.dataset.group = key;
    details.open = expanded;
    const summary = node('summary');
    const heading = node('span', '', 'library-heading');
    const info = [date(start(first)), `${copy('parts')}: ${parts.length}`, size(parts.reduce((n, p) => n + p.size, 0))];
    if (parts.every(p => p.durationMs != null)) info.push(duration(parts.reduce((n, p) => n + p.durationMs!, 0)));
    heading.append(node('strong', first.roomName), node('span', info.join(' · ')));
    summary.append(heading);
    const missing = missingParts(parts);
    if (missing.length) summary.append(node('span', t('lib.missing', { n: missing.join(', ') }), 'library-missing'));
    const tools = node('div', '', 'library-tools');
    if (parts.length > 1 && playable(first)) {
      const all = action('playAll', () => play(group, 0, all), 'play', 'primary');
      tools.append(all);
    }
    if (summaries) tools.append(summaries.button(group));
    const folders = new Set(parts.map(p => p.driveFolderId).filter(validDriveId));
    for (const folder of folders) {
      const link = driveLink(folder, true);
      if (folders.size > 1) link.append(` · ${date(start(parts.find(p => p.driveFolderId === folder)!))}`);
      tools.append(link);
    }
    const list = node('ol');
    parts.forEach((r, i) => list.append(partRow(group, r, i)));
    details.append(summary, tools, list);
    return details;
  }
  function list(requested = page) {
    const search = field('search').value, day = field('date').value, status = field('status').value;
    el('status-text').textContent = copy(statuses.find(key => key === status) ?? 'all');
    const result = libraryPage(groups, { search, day, status }, requested);
    page = result.page;
    button('reset').disabled = !search && !day && !status;
    el('count').textContent = `${copy('sessions')}: ${result.count} / ${groups.length}`;
    el('pages').hidden = result.pages < 2;
    el('page').textContent = `${copy('page')} ${page} / ${result.pages}`;
    button('prev').disabled = page === 1;
    button('next').disabled = page === result.pages;
    const old = new Map([...el('groups').querySelectorAll('details')].map(d => [d.dataset.group, d.open]));
    const items = result.groups.map((g, i) => session(g, old.get(g.key) ?? i === 0));
    el('groups').replaceChildren(...items);
    if (!items.length && !stale) el('groups').append(node('p', rows.length ? copy('noResults') : t('admin.recordings.empty'), 'empty-hint'));
    controls();
  }
  button('reset').onclick = () => {
    field('search').value = field('date').value = field('status').value = '';
    list(1);
    field('search').focus();
  };
  function turn(delta: number) {
    list(page + delta);
    el('groups').querySelector('summary')?.focus();
  }
  button('prev').onclick = () => turn(-1);
  button('next').onclick = () => turn(1);

  function describeRemoval() {
    if (!selected) return;
    const { row, action } = selected;
    el('heading').textContent = copy(action);
    el('target').textContent = `${row.roomName} · ${date(start(row))} · ${row.fileName}`;
    el('warning').textContent = copy(`${action}Warning`);
    el('confirm').textContent = copy(busy ? 'working' : action);
    el('dialog-error').textContent = stale ? copy('unconfirmed') : '';
  }
  function confirmRemoval(row: Recording, action: Removal) {
    if (busy || stale || download || dialog.open) return;
    selected = { row, action };
    describeRemoval();
    dialog.showModal();
  }
  button('cancel').onclick = () => dialog.close();
  dialog.oncancel = event => { if (busy) event.preventDefault(); };
  dialog.onclose = () => {
    selected = undefined;
    if (stale) button('refresh').focus();
  };
  button('confirm').onclick = () => {
    if (selected && dialog.open) void change(selected.row, selected.action);
  };
  function controls() {
    button('refresh').disabled = busy;
    button('cancel').disabled = busy;
    button('confirm').disabled = busy || stale || !!download;
    for (const b of root.querySelectorAll<HTMLButtonElement>('[data-action]')) {
      b.disabled = busy || stale || (!!download && !['play', 'playAll', 'retry'].includes(b.dataset.action!));
    }
  }
  function accessLost() {
    summaries?.clear();
    stale = true;
    player.stop();
    download?.abort();
    controls();
    feedback(undefined, 'expired');
  }
  async function change(row: Recording, scope: Removal | 'retry') {
    if (busy || stale || (download && scope !== 'retry') || !rows.includes(row)) return;
    busy = true;
    const token = ++revision;
    controls();
    describeRemoval();
    feedback('working');
    try {
      await changeRecording(row, scope, api);
    } catch (failure) {
      if (token !== revision) return;
      busy = false;
      if (failure instanceof DOMException && failure.name === 'NotAllowedError') {
        dialog.close();
        return accessLost();
      }
      stale = true;
      if (playback?.group.parts[playback.index].id === row.id) player.stop();
      feedback(undefined, 'unconfirmed');
      describeRemoval();
      controls();
      if (dialog.open) button('cancel').focus();
      else button('refresh').focus();
      return;
    }
    if (token !== revision) return;
    if (scope !== 'retry' && playback?.group.parts[playback.index].id === row.id) player.stop();
    busy = false;
    dialog.close();
    await refresh(scope === 'retry' ? 'retrySent' : 'updated');
    button('refresh').focus({ preventScroll: true });
  }

  async function read(r: Recording, drive: boolean, signal: AbortSignal) {
    try {
      return await readPart(r, drive, signal);
    } catch (failure) {
      if (!signal.aborted && failure instanceof DOMException && failure.name === 'NotAllowedError') {
        accessLost();
      }
      throw failure;
    } finally {
      if (!signal.aborted) void refreshAudit().catch(() => {
        if (!error && !signal.aborted) feedback(notice, 'auditError');
      });
    }
  }
  async function save(r: Recording, drive: boolean) {
    if (download || busy || stale || dialog.open) return;
    const controller = download = new AbortController();
    feedback('downloading');
    controls();
    try {
      const blob = await read(r, drive, controller.signal);
      if (controller.signal.aborted) return;
      const link = node('a');
      const url = URL.createObjectURL(blob);
      try {
        link.href = url;
        link.download = r.fileName.replace(/[^\w.-]/g, '_').replace(/(?:\.webm)?$/i, '.webm');
        link.click();
        if (notice === 'downloading') feedback(undefined, error);
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      if (!controller.signal.aborted) feedback(undefined, 'downloadError');
    } finally {
      if (download === controller) download = undefined;
      controls();
    }
  }

  function schedule() {
    window.clearTimeout(poll);
    if (stale || !rows.some(r => status(r) === 'pending' || (local(r) && r.cleanupAt))) return;
    poll = window.setTimeout(() => {
      if (document.hidden || busy || download || dialog.open || el('groups').contains(document.activeElement)) schedule();
      else void refresh(undefined, true);
    }, 30_000);
  }
  function draw(next: Recording[]) {
    if (language !== getLang()) labels();
    rows = next;
    groups = groupRecordings(rows);
    const totals = storage(rows);
    el('totals').replaceChildren();
    function metric(key: Message, value: string) {
      const box = node('div');
      box.append(node('dt', copy(key)), node('dd', value));
      el('totals').append(box);
    }
    metric('sessions', String(groups.length));
    metric('onServer', size(totals.server));
    metric('saved', size(totals.saved));
    if (!player.refresh(groups)) feedback(undefined, 'changed');
    list();
    schedule();
  }
  function render(next: Recording[]) {
    if (dash.classList.contains('hidden')) return;
    if (next === rows || busy || dialog.open) {
      if (language !== getLang()) draw(rows);
      return;
    }
    ++revision;
    stale = !validLibrary(next);
    if (stale) {
      player.stop();
      saveRows(rows);
      feedback(undefined, 'refreshError');
      draw(rows);
    } else {
      feedback();
      draw(next);
    }
  }
  async function refresh(done?: Message, background = false) {
    if (busy || dialog.open) return;
    const token = ++revision;
    if (!background) {
      busy = true;
      controls();
      feedback('working');
    }
    try {
      const result = await api<{ recordings?: Recording[]; error?: string }>('/api/recordings');
      if (token !== revision) return;
      if (result?.error === 'unauthorized') return accessLost();
      if (!validLibrary(result?.recordings)) throw new Error('Missing list');
      if (background && (dialog.open || el('groups').contains(document.activeElement) ||
          JSON.stringify(rows) === JSON.stringify(result.recordings))) return;
      stale = false;
      saveRows(result.recordings);
      if (!background) feedback(done);
      draw(result.recordings);
    } catch {
      if (token !== revision) return;
      stale = true;
      player.stop();
      feedback(undefined, 'refreshError');
    } finally {
      if (token === revision) {
        busy = false;
        controls();
        schedule();
      }
    }
  }
  button('refresh').onclick = () => void refresh();
  function clear() {
    ++revision;
    window.clearTimeout(poll);
    player.stop();
    download?.abort();
    download = selected = origin = undefined;
    busy = false;
    dialog.close();
    rows = [];
    groups = [];
    el('groups').replaceChildren();
    el('totals').replaceChildren();
    feedback();
  }
  // A dashboard refresh can return to sign-in without unloading this page.
  new MutationObserver(() => { if (dash.classList.contains('hidden')) clear(); })
    .observe(dash, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', event => {
    if (event.persisted && !dash.classList.contains('hidden')) void refresh();
  });
  return { render };
}
