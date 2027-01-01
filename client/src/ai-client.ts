export type Language = 'en' | 'vi';
export type Settings = {
  revision: string; enabled: boolean; hasKey: boolean;
  transcriptionModel: 'gpt-transcribe'; summaryModel: 'gpt-5.4-mini' | 'gpt-5.5';
  maxMinutes: number; language: Language;
  /** RP-49: optional self-hosted recognizer on the local network. */
  localAsrUrl?: string;
  /** RP-50: optional self-hosted chat model for the summary step. */
  localLlmUrl?: string;
  localLlmModel?: string;
};

const language = (s: unknown): s is Language => s === 'vi' || s === 'en';
const nonempty = (s: unknown): s is string => typeof s === 'string' && !!s.trim();
export const validMinutes = (n: number) => Number.isInteger(n) && n >= 1 && n <= 480;
export const validKey = (key: string) => /^sk-[A-Za-z0-9_-]{20,500}$/.test(key);

// Keep HTTP failures distinct from successful jobs with a public error code.
// Never surface provider response bodies, exception strings or credential data.
async function request(path: string, signal?: AbortSignal, method = 'GET', body?: object) {
  const headers: Record<string, string> = { 'X-OpenRoom': '1' };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`/api/admin/${path}`, {
    method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers,
    signal, body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (response.status === 401 || (response.status === 403 && !data?.error)) throw new Error('unauthorized');
  if (!response.ok) {
    const errors = ['stale','disabled','busy','duration','incomplete','invalid','consent','unauthorized','storage','unavailable'];
    throw new Error(errors.includes(data?.error) ? data.error : 'unconfirmed');
  }
  if (!nonempty(data?.revision)) throw new Error('unconfirmed');
  return data;
}

function settings(data: Settings): Settings {
  const { revision, enabled, hasKey, transcriptionModel, summaryModel, language: lang, maxMinutes, localAsrUrl, localLlmUrl, localLlmModel } = data;
  if (!nonempty(revision) || typeof enabled !== 'boolean' || typeof hasKey !== 'boolean' ||
      transcriptionModel !== 'gpt-transcribe' || !['gpt-5.4-mini', 'gpt-5.5'].includes(summaryModel) ||
      !language(lang) || !validMinutes(maxMinutes) ||
      (localAsrUrl !== undefined && (typeof localAsrUrl !== 'string' || !localAsrUrl.trim() || localAsrUrl.length > 300)) ||
      (localLlmUrl !== undefined && (typeof localLlmUrl !== 'string' || !localLlmUrl.trim() || localLlmUrl.length > 300)) ||
      (localLlmModel !== undefined && (typeof localLlmModel !== 'string' || !localLlmModel.trim() || localLlmModel.length > 100))) throw new Error('unconfirmed');
  return { revision, enabled, hasKey, transcriptionModel, summaryModel, language: lang, maxMinutes,
    ...(localAsrUrl ? { localAsrUrl } : {}), ...(localLlmUrl ? { localLlmUrl } : {}), ...(localLlmModel ? { localLlmModel } : {}) };
}

export async function readSettings(signal: AbortSignal) {
  return settings(await request('ai', signal));
}

export async function saveSettings(input: Settings, key: string, remove: boolean, signal?: AbortSignal) {
  const { hasKey, ...body } = settings(input);
  if ((key && !validKey(key)) || (remove && (key || (body.enabled && !body.localAsrUrl))) ||
      (body.enabled && !hasKey && !key && !body.localAsrUrl)) throw new Error('invalid');
  const updated = settings(await request('ai', signal, 'PUT', {
    ...body, ...(key && { apiKey: key }), ...(remove && { removeKey: true }),
  }));
  if (updated.hasKey !== (!remove && (hasKey || !!key)) || updated.enabled !== body.enabled ||
      updated.summaryModel !== body.summaryModel || updated.language !== body.language ||
      updated.maxMinutes !== body.maxMinutes || (updated.localAsrUrl ?? '') !== (body.localAsrUrl ?? '') ||
      (updated.localLlmUrl ?? '') !== (body.localLlmUrl ?? '') || (updated.localLlmModel ?? '') !== (body.localLlmModel ?? '')) throw new Error('unconfirmed');
  return updated;
}

export type Kind = 'meeting' | 'lesson';
export type SummaryState = {
  status: 'none' | 'running' | 'complete' | 'failed' | 'cancelled';
  revision: string; total: number; completed: number; error?: string;
  summary?: { text: string; createdAt: number; kind: Kind; language: Language };
};
export type Generation = {
  revision: string; settingsRevision: string; partIds: string[]; consent: boolean; kind: Kind; language: Language;
};
const validKind = (v: unknown) => v === 'meeting' || v === 'lesson';
const validId = (s: string) => nonempty(s) && s !== '.' && s !== '..';

export async function summaryRequest(id: string, signal: AbortSignal,
  action: 'read' | 'start' | 'cancel' | 'delete' = 'read', input?: Generation | { revision: string }): Promise<SummaryState> {
  if (!validId(id) || (action !== 'read' && !nonempty(input?.revision))) throw new Error('invalid');
  let body;
  if (action === 'start') {
    if (!input || !('partIds' in input)) throw new Error('invalid');
    const { revision, settingsRevision, partIds, consent, kind, language: lang } = input;
    if (consent !== true || !nonempty(settingsRevision) || partIds[0] !== id || !partIds.every(validId) ||
        !validKind(kind) || !language(lang)) throw new Error('invalid');
    body = { revision, settingsRevision, partIds, consent, kind, language: lang };
  } else if (action !== 'read') body = { revision: input!.revision };
  const method = { read: 'GET', start: 'PUT', cancel: 'POST', delete: 'DELETE' }[action];
  const path = `summaries/${encodeURIComponent(id)}${action === 'cancel' ? '/cancel' : ''}`;
  const data: SummaryState = await request(path, signal, method, body);
  const { total, completed, status, summary } = data;
  if (!['none','running','complete','failed','cancelled'].includes(status) ||
      !Number.isSafeInteger(total) || !Number.isSafeInteger(completed) || completed < 0 || completed > total ||
      (status === 'complete' && !summary) || (summary && (!nonempty(summary.text) || !validKind(summary.kind) ||
        !language(summary.language) || !Number.isFinite(summary.createdAt)))) throw new Error('unconfirmed');
  return data;
}

// Allow ordinary headings/emphasis/lists, not embedded HTML, links or remote
// images. Encode brackets rather than backslash-escaping untrusted backslashes.
export function markdown(text: string) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/`/g, '&#96;').replace(/~/g, '&#126;').replace(/^-{3,}/gm, s => '&#45;'.repeat(s.length))
    .replace(/\[/g, '&#91;').replace(/\]/g, '&#93;').replace(/:\/\//g, '&#58;//');
}
