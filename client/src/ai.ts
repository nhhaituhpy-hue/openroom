import { t } from './i18n';
import { icon } from './icons';
import {
  markdown, readSettings, saveSettings, summaryRequest, validKey, validMinutes,
  type Generation, type Settings, type SummaryState,
} from './ai-client';
import { local, start, validDriveId, type Group } from './recording-library-model';
import { buildMinutes } from './minutes-model';
import './ai.css';

const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const input = (id: string) => el(id) as HTMLInputElement;
const select = (id: string) => el(id) as HTMLSelectElement;
const msg = (key: string) => key ? t(`ai.${key}`) : '';
const publicErrors = ['stale','disabled','busy','duration','incomplete','invalid','consent','unauthorized',
  'storage','unavailable','audio','silence','source','credentials','quota','provider','interrupted','timeout'];
function reason(error: unknown) {
  const code = error instanceof Error ? error.message : error;
  return typeof code === 'string' && publicErrors.includes(code) ? code : 'unconfirmed';
}
function feedback(field: HTMLInputElement, key = '') {
  const id = field.id;
  el(`${id}-error`).textContent = msg(key);
  field.setAttribute('aria-invalid', String(!!key));
  field.setAttribute('aria-describedby', `${id}-example` + (key ? ` ${id}-error` : ''));
}

// Bound the modal lock even on a lost reply. Never replay an uncertain write.
function writeDeadline(token: AbortController, fail: () => void) {
  const timer = window.setTimeout(() => { token.abort(); fail(); }, 30000);
  const clear = () => window.clearTimeout(timer);
  token.signal.addEventListener('abort', clear, { once: true });
  return clear;
}

function initSettings(expire: () => void) {
  const panel = el('ai-settings'), editor = el('ai-editor'), edit = button('ai-edit');
  const form = el('ai-form') as HTMLFormElement, fields = el('ai-fields') as HTMLFieldSetElement;
  const key = input('ai-key'), minutes = input('ai-minutes'), enabled = input('ai-enabled'), remove = input('ai-remove');
  const language = select('ai-language'), model = select('ai-model');
  let current: Settings | undefined, request: AbortController | undefined;
  let status = '', error = '', badKey = '', badMinutes = '';

  function render() {
    el('ai-error').textContent = msg(error);
    el('ai-status').textContent = msg(status);
    el('ai-has-key').textContent = current ? msg(current.hasKey ? 'hasKey' : 'noKey') : '';
    form.hidden = !current;
    fields.disabled = !!request || !!error;
    edit.disabled = status === 'working';
    edit.setAttribute('aria-expanded', String(!editor.hidden));
    el('ai-reload').hidden = !error;
    remove.parentElement!.hidden = !current?.hasKey;
    enabled.disabled = key.disabled = remove.checked;
    feedback(key, badKey);
    feedback(minutes, badMinutes);
  }
  function close(notice = '') {
    request?.abort();
    request = current = undefined;
    status = notice;
    error = badKey = badMinutes = key.value = '';
    remove.checked = enabled.checked = false;
    editor.hidden = true;
    render();
  }
  function failed(failure: unknown) {
    request = undefined;
    key.value = status = '';
    error = reason(failure);
    if (error === 'unauthorized') return expire();
    render();
    button('ai-reload').focus();
  }
  async function open() {
    if (panel.hidden || status === 'working') return;
    close('loading');
    const token = request = new AbortController();
    editor.hidden = false;
    render();
    try {
      const data = await readSettings(token.signal);
      if (request !== token) return;
      request = undefined;
      current = data;
      status = '';
      enabled.checked = data.enabled;
      language.value = data.language;
      model.value = data.summaryModel;
      minutes.value = String(data.maxMinutes);
      render();
      if (document.activeElement === edit || document.activeElement === el('ai-reload')) enabled.focus();
    } catch (failure) { if (request === token) failed(failure); }
  }
  function discard() { close(); edit.focus(); }
  edit.onclick = () => editor.hidden ? void open() : discard();
  button('ai-reload').onclick = () => void open();
  button('ai-discard').onclick = discard;
  remove.onchange = () => {
    if (remove.checked) { key.value = badKey = ''; enabled.checked = false; }
    render();
  };
  key.oninput = enabled.onchange = () => { badKey = ''; feedback(key); };
  minutes.oninput = () => { badMinutes = ''; feedback(minutes); };
  form.onsubmit = async event => {
    event.preventDefault();
    if (!current || request || error || panel.hidden) return;
    const maxMinutes = Number(minutes.value);
    badKey = (key.value ? !validKey(key.value) : enabled.checked && !current.hasKey) ? 'keyInvalid' : '';
    badMinutes = validMinutes(maxMinutes) ? '' : 'minutesInvalid';
    if (badKey || badMinutes) {
      render();
      return (badKey ? key : minutes).focus();
    }
    const token = request = new AbortController();
    const finish = writeDeadline(token, () => { if (request === token) failed('unconfirmed'); });
    const removing = remove.checked;
    status = 'working';
    render();
    try {
      const data = await saveSettings({ ...current, maxMinutes, enabled: enabled.checked,
        language: language.value as Settings['language'], summaryModel: model.value as Settings['summaryModel'] },
        key.value, removing, token.signal);
      if (request !== token) return;
      close(removing && !data.hasKey ? 'removed' : data.enabled ? 'saved' : 'savedOff');
      edit.focus();
    } catch (failure) { if (request === token) failed(failure); }
    finally { finish(); }
  };
  close();
  return {
    show() { panel.hidden = false; },
    clear() { close(); panel.hidden = true; },
    render,
    clearKey() { key.value = badKey = ''; feedback(key); },
    discard() { if (status !== 'working') close(); },
    visit() {
      edit.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'start' });
      if (editor.hidden) void open();
    },
  };
}

type Progress = Pick<SummaryState, 'status' | 'completed' | 'total'>;
// Match the server's ordered recording identity. Moving bytes to Drive is not a new run.
function recordingIdentity({ parts }: Group) {
  return JSON.stringify(parts.map(p => [p.id, p.sessionId, p.part, p.uploadedAt, p.size, p.startedAt, p.durationMs]));
}
function progress(state: Progress) {
  if (state.status === 'none') return '';
  if (state.status !== 'running') return msg(state.status);
  return t('ai.running', { done: String(state.completed), total: String(state.total) });
}

// No summary text or settings are cached in the library. A running job can
// outlive its dialog; one cancellable timer per first part tracks it in-place.
function watchJobs(update: (id: string, state: SummaryState) => void, fail: (id: string, error: unknown) => void) {
  const jobs = new Map<string, { request: AbortController; timer: number }>();
  function stop(id: string) {
    const job = jobs.get(id);
    if (!job) return;
    window.clearTimeout(job.timer);
    job.request.abort();
    jobs.delete(id);
  }
  function start(id: string) {
    stop(id);
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const state = await summaryRequest(id, request.signal);
        if (!request.signal.aborted) update(id, state);
      } catch (error) {
        if (!request.signal.aborted) fail(id, error);
      }
    }, 2500);
    jobs.set(id, { request, timer });
  }
  return { start, stop, clear() { for (const id of jobs.keys()) stop(id); } };
}

export function initAi(date: (ts: number) => string, expire: () => void) {
  const settings = initSettings(expire);
  const dialog = el('summary-dialog') as HTMLDialogElement;
  const part = (name: string) => el(`summary-${name}`);
  const consent = input('summary-consent'), kind = select('summary-kind'), language = select('summary-language');
  const bar = part('progress') as HTMLProgressElement;
  const known = new Map<string, Progress & { identity: string }>();
  const watch = watchJobs(accept, failure);
  let group: Group | undefined, config: Settings | undefined, state: SummaryState | undefined;
  let request: AbortController | undefined;
  let error = '', notice = '', exported = '', mode: 'view' | 'delete' | 'regenerate' = 'view';
  let invalid = false, writing = false, suspended = false;
  // RP-43: set by the recording library so a minutes entry can open the right
  // part at the right offset. Without it the entries stay plain text.
  let seekRecording: ((group: Group, index: number, offsetMs: number) => void) | undefined;
  const active = () => group?.parts[0].id;

  function reconcile(target: Group) {
    const id = target.parts[0].id;
    const entry = known.get(id);
    if (!entry && id !== active()) return;
    const identity = recordingIdentity(target);
    if (entry && entry.identity !== identity) {
      watch.stop(id);
      known.delete(id);
    }
    // A library refresh can race the first GET, before a badge exists.
    if (group && id === active() && recordingIdentity(group) !== identity) {
      group = target;
      if (!writing) failure(id, 'stale');
    }
  }
  function label(trigger: HTMLButtonElement, id: string) {
    const entry = known.get(id);
    const suffix = entry && progress(entry);
    trigger.textContent = msg('summary') + (suffix ? ` · ${suffix}` : '');
    trigger.insertAdjacentHTML('afterbegin', icon('message-square', 16));
  }
  function refreshLabels() {
    for (const trigger of document.querySelectorAll<HTMLButtonElement>('[data-action="summary"]')) {
      label(trigger, trigger.dataset.first!);
    }
  }
  function clearConsent() {
    consent.checked = invalid = false;
    feedback(consent);
  }
  function reset() {
    request?.abort();
    request = config = state = group = undefined;
    mode = 'view';
    writing = suspended = false;
    error = notice = exported = '';
    clearConsent();
    for (const key of ['text','target','info','models','details','status','error','blocked','export']) part(key).textContent = '';
  }
  function clear() {
    reset();
    dialog.close();
    watch.clear();
    known.clear();
    refreshLabels();
    settings.clear();
  }
  function blocked() {
    if (!config || !group) return '';
    if (!config.enabled || !config.hasKey) return 'disabled';
    const { parts } = group;
    if (parts.some(p => !local(p) && !validDriveId(p.driveId))) return 'source';
    if (parts.some((p, i) => p.part != null && p.part !== i + 1)) return 'incomplete';
    if (parts.reduce((n, p) => n + (p.durationMs ?? 0), 0) > config.maxMinutes * 60000) return 'duration';
    return '';
  }
  function render() {
    if (!group || suspended) return;
    const { parts } = group, first = parts[0];
    part('target').textContent = `${first.roomName} · ${date(start(first))}`;
    const length = parts.every(p => p.durationMs != null)
      ? t('ai.length', { minutes: String(Math.ceil(parts.reduce((n, p) => n + p.durationMs!, 0) / 60000)) })
      : msg('unknown');
    const info = [t('ai.parts', { count: String(parts.length) }), length];
    if (config) info.push(t('ai.limit', { minutes: String(config.maxMinutes) }));
    part('info').textContent = info.join(' · ');
    const saved = state?.summary, running = state?.status === 'running';
    const issue = blocked();
    const available = !!state && !running && !error;
    const options = available && !issue && (!saved || mode === 'regenerate');
    part('status').textContent = notice ? msg(notice) : state ? progress(state) : '';
    part('error').textContent = msg(error || (state?.status === 'failed' ? reason(state.error) : ''));
    part('refresh').hidden = !error;
    part('running').hidden = !running;
    if (state && running) {
      if (state.total) { bar.max = state.total; bar.value = state.completed; }
      else bar.removeAttribute('value');
    }
    part('output').hidden = !available || !saved || mode !== 'view';
    part('text').textContent = !part('output').hidden && saved ? saved.text : '';
    part('text').lang = saved?.language ?? '';
    renderMinutes(part('output').hidden || mode !== 'view' ? undefined : saved);
    part('details').textContent = saved ? `${msg(saved.kind)} · ${msg(saved.language)} · ${date(saved.createdAt)}` : '';
    part('export').textContent = msg(exported);
    part('confirmation').hidden = mode !== 'delete';
    part('blocked').hidden = !available || !issue || mode !== 'view';
    part('blocked').textContent = msg(issue);
    part('settings').hidden = !!request || running || mode !== 'view' || !(issue === 'disabled' || issue === 'duration' ||
      error === 'disabled' || state?.error === 'credentials');
    part('regenerate').hidden = !!issue;
    part('options').hidden = !options;
    part('models').textContent = config ? `${msg('transcription')}: ${config.transcriptionModel} · ${msg('model')}: ${config.summaryModel}` : '';
    part('replace').hidden = part('back').hidden = !saved;
    part('start').textContent = msg(saved ? 'restart' : state?.status === 'none' ? 'start' : 'retry');
    feedback(consent, invalid ? 'consent' : '');
    for (const control of dialog.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>('button,input,select')) {
      control.disabled = control.id === 'summary-close' ? writing : !!request;
    }
  }
  // RP-43: only a timestamp the summary text really carries, and only where the
  // recording covers it, becomes a button. Missing parts are said out loud.
  function renderMinutes(saved: SummaryState['summary'] | undefined) {
    const box = document.getElementById('summary-minutes');
    const list = document.getElementById('summary-minutes-list');
    const note = document.getElementById('summary-minutes-note');
    if (!box || !list || !note || !group) return;
    list.textContent = '';
    note.textContent = '';
    const doc = saved ? buildMinutes(saved.text, group.parts) : undefined;
    box.hidden = !doc;
    if (!doc) return;
    const notes: string[] = [];
    if (doc.warnings.includes('no-timestamps')) notes.push('minutesNone');
    if (doc.warnings.includes('gap')) notes.push('minutesGap');
    if (doc.warnings.includes('beyond')) notes.push('minutesBeyond');
    if (doc.warnings.includes('unlinked')) notes.push('minutesUnlinked');
    note.textContent = notes.map((key) => msg(key)).join(' ');
    const clock = (atMs: number) => {
      const total = Math.floor(atMs / 1000);
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    };
    for (const segment of doc.segments) {
      const item = document.createElement('li');
      const text = document.createElement('span');
      text.textContent = segment.text;
      if (segment.source && seekRecording) {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'ghost compact';
        open.textContent = clock(segment.atMs);
        open.setAttribute('aria-label', t('ai.minutesOpen', { t: clock(segment.atMs) }));
        open.onclick = () => {
          if (!group || !segment.source) return;
          seekRecording?.(group, segment.source.index, segment.source.offsetMs);
          dialog.close();
        };
        item.append(open, text);
      } else {
        const stamp = document.createElement('span');
        stamp.className = 'muted';
        stamp.textContent = `${clock(segment.atMs)} · ${msg('minutesNoSource')}`;
        item.append(stamp, text);
      }
      list.append(item);
    }
  }

  function failure(id: string, failure: unknown) {
    watch.stop(id);
    known.delete(id);
    refreshLabels();
    const code = reason(failure);
    if (code === 'unauthorized') return expire();
    if (id !== active()) return;
    request?.abort();
    request = state = undefined;
    writing = false;
    mode = 'view';
    notice = '';
    error = code;
    clearConsent();
    render();
    part('refresh').focus();
  }
  function accept(id: string, next: SummaryState) {
    watch.stop(id);
    const { status, completed, total } = next;
    const identity = group && id === active() ? recordingIdentity(group) : known.get(id)?.identity;
    if (status === 'none' || !identity) known.delete(id);
    else known.set(id, { status, completed, total, identity });
    refreshLabels();
    if (status === 'running') watch.start(id);
    if (id !== active()) return;
    const hadCancelFocus = document.activeElement === part('cancel');
    state = next;
    request = undefined;
    mode = 'view';
    writing = false;
    clearConsent();
    render();
    if (hadCancelFocus && status !== 'running') part('close').focus();
  }
  async function open(target: Group) {
    if (writing || el('ai-settings').hidden) return;
    reset();
    group = target;
    const id = target.parts[0].id;
    watch.stop(id);
    const token = request = new AbortController();
    notice = 'loading';
    render();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const [data, next] = await Promise.all([readSettings(token.signal), summaryRequest(id, token.signal)]);
      if (token !== request) return;
      config = data;
      notice = '';
      kind.value = next.summary?.kind ?? 'meeting';
      language.value = next.summary?.language ?? data.language;
      accept(id, next);
    } catch (error) { if (token === request) failure(id, error); }
  }
  async function change(action: 'start' | 'cancel' | 'delete') {
    if (!dialog.open || request || !group || !config || !state || error) return;
    const target = group;
    const id = target.parts[0].id;
    const { revision, status } = state;
    let body: Generation | { revision: string } = { revision };
    if (action === 'start') {
      if (part('options').hidden || blocked()) return;
      if (!consent.checked) {
        invalid = true;
        feedback(consent, 'consent');
        return consent.focus();
      }
      body = { revision, settingsRevision: config.revision, partIds: group.parts.map(p => p.id),
        consent: true, language: language.value as Generation['language'], kind: kind.value as Generation['kind'] };
    } else if (action === 'delete' ? mode !== 'delete' || !state.summary : status !== 'running') return;
    watch.stop(id);
    const token = request = new AbortController();
    const finish = writeDeadline(token, () => { if (request === token) failure(id, 'unconfirmed'); });
    notice = 'working';
    writing = true;
    render();
    try {
      const next = await summaryRequest(id, token.signal, action, body);
      if (token !== request) return;
      // Let an in-flight mutation finish, but never apply it to a changed run.
      if (group !== target) return failure(id, 'stale');
      notice = action === 'delete' && next.status === 'none' ? 'deleted' : '';
      accept(id, next);
      part('close').focus();
    } catch (error) { if (token === request) failure(id, error); }
    finally { finish(); }
  }
  function choose(next: typeof mode, focus: string) {
    if (request || !state?.summary || state.status === 'running') return;
    mode = next;
    exported = '';
    clearConsent();
    render();
    part(focus).focus();
  }
  dialog.oncancel = event => { if (writing) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog.open) return;
    const id = active();
    // Opening pauses this row's poll. A quick dismissal before GET resolves
    // must not strand the last known running job.
    if (id && !state && known.get(id)?.status === 'running') watch.start(id);
    reset();
  };
  part('close').onclick = () => { if (!writing) dialog.close(); };
  part('refresh').onclick = () => { if (group) void open(group); };
  part('settings').onclick = event => {
    event.preventDefault();
    if (request || part('settings').hidden) return;
    dialog.close();
    settings.visit();
  };
  part('regenerate').onclick = () => choose('regenerate', 'kind');
  part('back').onclick = () => choose('view', 'regenerate');
  part('delete').onclick = () => choose('delete', 'keep');
  part('keep').onclick = () => choose('view', 'delete');
  part('confirm').onclick = () => void change('delete');
  part('start').onclick = () => void change('start');
  part('cancel').onclick = () => void change('cancel');
  kind.onchange = language.onchange = clearConsent;
  consent.onchange = () => { invalid = false; feedback(consent); };

  async function exportSummary(copy: boolean) {
    if (request || !state?.summary || !group || part('output').hidden || !dialog.open) return;
    const id = group.parts[0].id;
    const token = request = new AbortController();
    exported = 'loading';
    render();
    try {
      const latest = await summaryRequest(id, token.signal);
      if (token !== request) return;
      if (latest.revision !== state.revision || latest.summary?.text !== state.summary.text) throw new Error('stale');
    } catch (error) { if (token === request) failure(id, error); return; }
    const { text, createdAt } = state.summary;
    try {
      if (copy) await navigator.clipboard.writeText(text);
      else {
        const link = document.createElement('a');
        const url = URL.createObjectURL(new Blob([markdown(text)], { type: 'text/markdown;charset=utf-8' }));
        try {
          link.href = url;
          link.download = `OpenRoom-${createdAt}.md`;
          link.click();
        } finally { window.setTimeout(() => URL.revokeObjectURL(url), 30000); }
      }
      if (token === request) exported = copy ? 'copied' : '';
    } catch { if (token === request) exported = copy ? 'copyError' : 'downloadError'; }
    if (token === request) {
      request = undefined;
      render();
      part(copy ? 'copy' : 'download').focus();
    }
  }
  part('copy').onclick = () => void exportSummary(true);
  part('download').onclick = () => void exportSummary(false);
  document.addEventListener('openroom:lang', () => { settings.render(); render(); refreshLabels(); });
  el('dash-logout').addEventListener('click', settings.discard);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) settings.clearKey();
    if (!group || !dialog.open) return;
    if (document.hidden) {
      // Returning from another tab requires fresh settings and fresh consent.
      // Never abort or replay a mutation that may already have reached the server.
      suspended = true;
      clearConsent();
      part('text').textContent = '';
      if (!writing && request) { request.abort(); request = undefined; }
    } else if (suspended) {
      suspended = false;
      if (!writing) void open(group);
    }
  });
  window.addEventListener('pagehide', clear);
  window.addEventListener('pageshow', event => {
    if (event.persisted && !el('dash-view').classList.contains('hidden')) settings.show();
  });
  return { show: settings.show, clear,
    setSeek(fn: (group: Group, index: number, offsetMs: number) => void) { seekRecording = fn; },
    button(group: Group) {
      reconcile(group);
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'tonal';
      trigger.dataset.action = 'summary';
      trigger.dataset.first = group.parts[0].id;
      trigger.setAttribute('aria-haspopup', 'dialog');
      label(trigger, trigger.dataset.first);
      trigger.onclick = () => { if (!trigger.disabled && !dialog.open) void open(group); };
      return trigger;
    },
  };
}
