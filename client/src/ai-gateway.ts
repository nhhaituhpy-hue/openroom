export type GatewayLanguage = 'vi' | 'en';
export type GatewayKind = 'meeting' | 'lesson';

export interface GatewaySettings {
  revision: string;
  enabled: boolean;
  hasKey: boolean;
  configuredUrl: boolean;
  gatewayOrigin: string;
  summaryModel: string;
  language: GatewayLanguage;
}

export interface LiveSummaryResult {
  text: string;
  kind: GatewayKind;
  language: GatewayLanguage;
  linesUsed: number;
  createdAt: number;
}

const MODEL_RE = /^[a-zA-Z0-9._:/-]{1,128}$/;
const KEY_RE = /^[\x21-\x7e]{8,512}$/;

export const validGatewayModel = (model: string): boolean => MODEL_RE.test(model.trim());
export const validGatewayKey = (key: string): boolean => KEY_RE.test(key);

const publicErrors = [
  'stale', 'disabled', 'busy', 'empty', 'invalid', 'consent',
  'unauthorized', 'forbidden', 'storage', 'credentials', 'quota', 'provider', 'timeout', 'interrupted',
];

async function gwFetch(path: string, method = 'GET', body?: object, signal?: AbortSignal) {
  const headers: Record<string, string> = { 'X-OpenRoom': '1' };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers,
    signal,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401 || (res.status === 403 && !data?.error)) throw new Error('unauthorized');
  if (!res.ok) {
    throw new Error(publicErrors.includes(data?.error) ? data.error : 'unconfirmed');
  }
  return data;
}

function parseSettings(data: any): GatewaySettings {
  if (!data || typeof data.revision !== 'string' || !data.revision.trim() ||
      typeof data.enabled !== 'boolean' || typeof data.hasKey !== 'boolean' ||
      typeof data.configuredUrl !== 'boolean' || typeof data.gatewayOrigin !== 'string' ||
      typeof data.summaryModel !== 'string' || !validGatewayModel(data.summaryModel) ||
      (data.language !== 'vi' && data.language !== 'en')) {
    throw new Error('unconfirmed');
  }
  return {
    revision: data.revision,
    enabled: data.enabled,
    hasKey: data.hasKey,
    configuredUrl: data.configuredUrl,
    gatewayOrigin: data.gatewayOrigin,
    summaryModel: data.summaryModel,
    language: data.language,
  };
}

export async function readGatewaySettings(signal?: AbortSignal): Promise<GatewaySettings> {
  return parseSettings(await gwFetch('/api/admin/summary-gateway', 'GET', undefined, signal));
}

export async function saveGatewaySettings(
  input: GatewaySettings,
  key: string,
  removeKey: boolean,
  signal?: AbortSignal,
): Promise<GatewaySettings> {
  const model = input.summaryModel.trim();
  if (!validGatewayModel(model) || (key && !validGatewayKey(key)) ||
      (removeKey && (key || input.enabled)) || (input.enabled && !input.hasKey && !key)) {
    throw new Error('invalid');
  }
  const body = {
    revision: input.revision,
    enabled: input.enabled,
    summaryModel: model,
    language: input.language,
    ...(key ? { apiKey: key } : {}),
    ...(removeKey ? { removeKey: true } : {}),
  };
  return parseSettings(await gwFetch('/api/admin/summary-gateway', 'PUT', body, signal));
}

export async function summarizeLiveRoom(
  roomId: string,
  input: { kind: GatewayKind; language: GatewayLanguage; consent: boolean },
  signal?: AbortSignal,
): Promise<LiveSummaryResult> {
  if (!roomId || input.consent !== true) throw new Error('consent');
  const data = await gwFetch(`/api/rooms/${encodeURIComponent(roomId)}/summary`, 'POST', input, signal);
  if (!data || typeof data.text !== 'string' || !data.text.trim()) throw new Error('unconfirmed');
  return data as LiveSummaryResult;
}

export async function clearLiveTranscript(roomId: string): Promise<void> {
  if (!roomId) return;
  await gwFetch(`/api/rooms/${encodeURIComponent(roomId)}/transcript`, 'DELETE');
}

const el = (id: string) => document.getElementById(id)!;

export function initSummaryGateway(
  expire: () => void,
  translate: (key: string, vars?: Record<string, string>) => string,
) {
  const msg = (k: string) => k ? translate(`gw.${k}`) : '';
  const panel = document.getElementById('gw-settings');
  if (!panel) return { show() {}, clear() {}, render() {} };
  const editor = el('gw-editor');
  const edit = el('gw-edit') as HTMLButtonElement;
  const form = el('gw-form') as HTMLFormElement;
  const fields = el('gw-fields') as HTMLFieldSetElement;
  const enabled = el('gw-enabled') as HTMLInputElement;
  const key = el('gw-key') as HTMLInputElement;
  const remove = el('gw-remove') as HTMLInputElement;
  const model = el('gw-model') as HTMLInputElement;
  const language = el('gw-language') as HTMLSelectElement;
  const host = el('gw-host');
  let current: GatewaySettings | undefined;
  let request: AbortController | undefined;
  let status = '';
  let error = '';

  function render() {
    el('gw-status').textContent = msg(status);
    el('gw-error').textContent = msg(error);
    el('gw-has-key').textContent = current ? msg(current.hasKey ? 'hasKey' : 'noKey') : '';
    host.textContent = current
      ? (current.configuredUrl ? translate('gw.urlReady', { origin: current.gatewayOrigin }) : msg('urlMissing'))
      : '';
    form.hidden = !current;
    fields.disabled = !!request || !!error;
    edit.disabled = status === 'working';
    edit.setAttribute('aria-expanded', String(!editor.hidden));
    el('gw-reload').hidden = !error;
    remove.parentElement!.hidden = !current?.hasKey;
    enabled.disabled = key.disabled = remove.checked;
  }

  function close(notice = '') {
    request?.abort();
    request = current = undefined;
    status = notice;
    error = key.value = '';
    remove.checked = enabled.checked = false;
    editor.hidden = true;
    render();
  }

  function failed(err: unknown) {
    request = undefined;
    key.value = status = '';
    const code = err instanceof Error ? err.message : 'unconfirmed';
    error = publicErrors.includes(code) ? code : 'unconfirmed';
    if (error === 'unauthorized') return expire();
    render();
    (el('gw-reload') as HTMLButtonElement).focus();
  }

  async function open() {
    if (panel!.hidden || status === 'working') return;
    close('loading');
    const token = request = new AbortController();
    editor.hidden = false;
    render();
    try {
      const data = await readGatewaySettings(token.signal);
      if (request !== token) return;
      request = undefined;
      current = data;
      status = '';
      enabled.checked = data.enabled;
      model.value = data.summaryModel;
      language.value = data.language;
      render();
    } catch (err) {
      if (request === token) failed(err);
    }
  }

  edit.onclick = () => editor.hidden ? void open() : close();
  (el('gw-reload') as HTMLButtonElement).onclick = () => void open();
  (el('gw-discard') as HTMLButtonElement).onclick = () => { close(); edit.focus(); };
  remove.onchange = () => {
    if (remove.checked) {
      key.value = '';
      enabled.checked = false;
    }
    render();
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (!current || request || error || panel!.hidden) return;
    if (!validGatewayModel(model.value)) {
      error = 'modelInvalid';
      render();
      model.focus();
      return;
    }
    if ((key.value && !validGatewayKey(key.value)) || (enabled.checked && !current.hasKey && !key.value)) {
      error = 'keyInvalid';
      render();
      key.focus();
      return;
    }
    const token = request = new AbortController();
    status = 'working';
    error = '';
    render();
    try {
      const saved = await saveGatewaySettings(
        {
          ...current,
          enabled: enabled.checked,
          summaryModel: model.value.trim(),
          language: language.value as GatewayLanguage,
        },
        key.value,
        remove.checked,
        token.signal,
      );
      if (request !== token) return;
      close(remove.checked && !saved.hasKey ? 'removed' : saved.enabled ? 'saved' : 'savedOff');
      edit.focus();
    } catch (err) {
      if (request === token) failed(err);
    }
  };

  close();
  return {
    show() { panel!.hidden = false; },
    clear() { close(); panel!.hidden = true; },
    render,
  };
}
