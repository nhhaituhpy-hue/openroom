// Self-contained catalog and formatting helpers for client-side TinyASR live captions.
// Keep zero relative imports so Node 22 native test runner executes this file directly.

export interface AsrLanguageOption {
  code: string;
  label: string;
  file: string;
  mb: number;
}

export interface TinyAsrWord {
  text: string;
  start?: number;
  end?: number;
  join?: boolean;
}

export interface TinyAsrWorkerEvent {
  type: 'commit' | 'replace' | 'partial' | 'eou';
  words?: TinyAsrWord[];
  open?: TinyAsrWord[];
  tail?: TinyAsrWord[];
  at?: number;
  p?: number;
}

export interface ExtractedCommit {
  text: string;
  startSec?: number;
  endSec?: number;
}

export interface ExtractedEvents {
  hasPartial: boolean;
  partialText: string;
  commits: ExtractedCommit[];
  replaceAll?: ExtractedCommit[];
}

export interface CaptionEntry {
  id: number;
  peerId: string;
  displayName: string;
  lang: string;
  text: string;
  ts: number;
  startSec?: number;
  endSec?: number;
}

export interface CaptionState {
  entries: CaptionEntry[];
  partials: Map<string, { peerId: string; displayName: string; lang: string; text: string; ts: number }>;
}

export const ASR_LANGUAGES: readonly AsrLanguageOption[] = [
  { code: 'vi', label: 'Tiếng Việt', file: 'vi.tzf.gz', mb: 36.8 },
  { code: 'en', label: 'English', file: 'en-ru-uk.tzf.gz', mb: 33.4 },
  { code: 'ja', label: '日本語 (Japanese)', file: 'ja.tzf.gz', mb: 38.8 },
  { code: 'ko', label: '한국어 (Korean)', file: 'ko.tzf.gz', mb: 37.8 },
  { code: 'zh-Hans', label: '中文 (简体)', file: 'zh.tzf.gz', mb: 37.2 },
  { code: 'zh-Hant', label: '中文 (繁體)', file: 'zh.tzf.gz', mb: 37.2 },
  { code: 'fr', label: 'Français', file: 'fr-de.tzf.gz', mb: 32.3 },
  { code: 'de', label: 'Deutsch', file: 'fr-de.tzf.gz', mb: 32.3 },
  { code: 'es', label: 'Español', file: 'en-es-it-pt.tzf.gz', mb: 32.2 },
  { code: 'it', label: 'Italiano', file: 'en-es-it-pt.tzf.gz', mb: 32.2 },
  { code: 'pt', label: 'Português', file: 'en-es-it-pt.tzf.gz', mb: 32.2 },
  { code: 'th', label: 'ไทย (Thai)', file: 'th-lo.tzf.gz', mb: 36.8 },
  { code: 'id', label: 'Bahasa Indonesia', file: 'id-ms.tzf.gz', mb: 31.3 },
  { code: 'ru', label: 'Русский', file: 'en-ru-uk.tzf.gz', mb: 33.4 },
  { code: 'uk', label: 'Українська', file: 'en-ru-uk.tzf.gz', mb: 33.4 },
];

export function languagePackFor(code: string): AsrLanguageOption | undefined {
  const norm = code.trim().toLowerCase();
  const exact = ASR_LANGUAGES.find((item) => item.code.toLowerCase() === norm);
  if (exact) return exact;
  const base = norm.split('-')[0];
  return ASR_LANGUAGES.find((item) => item.code.toLowerCase() === base);
}

export function formatTinyAsrWords(words: TinyAsrWord[] | undefined): string {
  if (!Array.isArray(words) || !words.length) return '';
  let out = '';
  for (const w of words) {
    if (!w || typeof w.text !== 'string') continue;
    if (w.text === '\n' || w.text === '\n\n') {
      if (out && !out.endsWith(' ')) out += ' ';
      continue;
    }
    if (out && !w.join && !out.endsWith(' ')) out += ' ';
    out += w.text;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function wordBounds(words: TinyAsrWord[] | undefined): { startSec?: number; endSec?: number } {
  if (!Array.isArray(words) || !words.length) return {};
  const starts = words.map((w) => w.start).filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  const ends = words.map((w) => w.end).filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  return {
    ...(starts.length ? { startSec: starts[0] } : {}),
    ...(ends.length ? { endSec: ends[ends.length - 1] } : {}),
  };
}

export function extractWorkerEvents(evList: TinyAsrWorkerEvent[] | undefined): ExtractedEvents {
  const result: ExtractedEvents = { hasPartial: false, partialText: '', commits: [] };
  if (!Array.isArray(evList)) return result;
  for (const ev of evList) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'commit') {
      const text = formatTinyAsrWords(ev.words);
      if (text) {
        result.commits.push({ text, ...wordBounds(ev.words) });
      }
    } else if (ev.type === 'replace') {
      const text = formatTinyAsrWords(ev.words);
      result.replaceAll = text ? [{ text, ...wordBounds(ev.words) }] : [];
    } else if (ev.type === 'partial') {
      const openText = formatTinyAsrWords(ev.open);
      const tailText = formatTinyAsrWords(ev.tail);
      result.hasPartial = true;
      result.partialText = [openText, tailText].filter(Boolean).join(' ').trim();
    }
  }
  return result;
}

export function mergeCaptionEvent(
  state: CaptionState,
  event:
    | { type: 'partial'; data: { peerId: string; displayName: string; lang: string; text: string; ts: number } }
    | { type: 'commit'; data: CaptionEntry }
    | { type: 'clear' }
    | { type: 'history'; data: CaptionEntry[] },
  maxEntries = 300,
): CaptionState {
  if (event.type === 'clear') {
    state.partials.clear();
    return state;
  }
  if (event.type === 'history') {
    const seen = new Set(state.entries.map((e) => e.id));
    for (const entry of event.data) {
      if (!seen.has(entry.id)) {
        state.entries.push(entry);
        seen.add(entry.id);
      }
    }
    state.entries.sort((a, b) => a.id - b.id);
    if (state.entries.length > maxEntries) state.entries.splice(0, state.entries.length - maxEntries);
    return state;
  }
  if (event.type === 'partial') {
    if (!event.data.text) state.partials.delete(event.data.peerId);
    else state.partials.set(event.data.peerId, event.data);
    return state;
  }
  state.partials.delete(event.data.peerId);
  if (!state.entries.some((e) => e.id === event.data.id)) {
    state.entries.push(event.data);
    if (state.entries.length > maxEntries) state.entries.splice(0, state.entries.length - maxEntries);
  }
  return state;
}

export function sanitizeExportText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/`/g, '&#96;')
    .replace(/~/g, '&#126;')
    .replace(/^-{3,}/gm, (s) => '&#45;'.repeat(s.length))
    .replace(/\[/g, '&#91;')
    .replace(/\]/g, '&#93;')
    .replace(/:\/\//g, '&#58;//');
}

export function formatOffsetLabel(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatTranscriptMarkdown(entries: CaptionEntry[], roomName: string): string {
  const safeRoom = sanitizeExportText(roomName.trim() || 'OpenRoom');
  if (!entries.length) return `# ${safeRoom}\n`;
  const start = entries[0].ts;
  const lines = [`# ${safeRoom}`, ''];
  for (const entry of entries) {
    const stamp = formatOffsetLabel(entry.ts - start);
    const name = sanitizeExportText(entry.displayName.replace(/\s+/g, ' ').trim());
    const lang = sanitizeExportText(entry.lang);
    const text = sanitizeExportText(entry.text.replace(/\s+/g, ' ').trim());
    lines.push(`- **${stamp}** ${name} (${lang}): ${text}`);
  }
  return lines.join('\n') + '\n';
}
