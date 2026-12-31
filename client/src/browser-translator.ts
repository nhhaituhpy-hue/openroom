// Browser built-in Translator API wrapper for zero-token, on-device live caption translation
// (Chrome 138+, Edge 148+, Chrome Android 161+). Zero relative imports so Node 22 tests run directly.

export type TranslatorAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface BrowserTranslatorInstance {
  translate(input: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy?: () => void;
}

export interface BrowserTranslatorMonitor {
  addEventListener(type: string, listener: (ev: { loaded?: number; total?: number }) => void): void;
}

export interface BrowserTranslatorApi {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<TranslatorAvailability>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    signal?: AbortSignal;
    monitor?: (monitor: BrowserTranslatorMonitor) => void;
  }): Promise<BrowserTranslatorInstance>;
}

export interface TranslateLanguageOption {
  code: string;
  label: string;
}

export const TRANSLATE_LANGUAGES: readonly TranslateLanguageOption[] = [
  { code: 'vi', label: 'Tiếng Việt (vi)' },
  { code: 'en', label: 'English (en)' },
  { code: 'ja', label: '日本語 (ja)' },
  { code: 'ko', label: '한국어 (ko)' },
  { code: 'zh', label: '中文 (zh)' },
  { code: 'fr', label: 'Français (fr)' },
  { code: 'de', label: 'Deutsch (de)' },
  { code: 'es', label: 'Español (es)' },
  { code: 'it', label: 'Italiano (it)' },
  { code: 'pt', label: 'Português (pt)' },
  { code: 'ru', label: 'Русский (ru)' },
  { code: 'uk', label: 'Українська (uk)' },
  { code: 'th', label: 'ไทย (th)' },
  { code: 'id', label: 'Bahasa Indonesia (id)' },
  { code: 'ms', label: 'Bahasa Melayu (ms)' },
];

export type TranslatorStatusCode =
  | 'off'
  | 'unsupported'
  | 'checking'
  | 'ready'
  | 'downloading'
  | 'download-needed'
  | 'pair-unavailable'
  | 'error';

export interface TranslatorUiState {
  supported: boolean;
  targetLang: string;
  status: TranslatorStatusCode;
  pendingPair: { source: string; target: string } | null;
  downloadPercent: number | null;
}

export interface TranslatableEntry {
  id: number;
  lang: string;
  text: string;
}

const VALID_TARGET_CODES = new Set(TRANSLATE_LANGUAGES.map((l) => l.code));
const MAX_CACHE_ENTRIES = 500;
const MAX_QUEUE_ENTRIES = 60;
const MAX_TRANSLATED_CHARS = 1000;

export function normalizeTranslateLang(code: string | undefined | null): string {
  if (!code || typeof code !== 'string') return '';
  const cleaned = code.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned || cleaned === 'off') return '';
  const base = cleaned.split('-')[0];
  return /^[a-z]{2,3}$/.test(base) ? base : '';
}

export function resolveBrowserTranslatorApi(globalObj: unknown = globalThis): BrowserTranslatorApi | null {
  const api = (globalObj as { Translator?: unknown } | null | undefined)?.Translator as
    | Partial<BrowserTranslatorApi>
    | undefined;
  if (!api || typeof api.availability !== 'function' || typeof api.create !== 'function') {
    return null;
  }
  return api as BrowserTranslatorApi;
}

export function isBrowserTranslatorSupported(globalObj: unknown = globalThis): boolean {
  return resolveBrowserTranslatorApi(globalObj) !== null;
}

function cleanTranslatedText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TRANSLATED_CHARS);
}

export class BrowserCaptionTranslator {
  private readonly api: BrowserTranslatorApi | null;
  private readonly onUpdate: () => void;
  private readonly instances = new Map<string, BrowserTranslatorInstance>();
  private readonly unavailablePairs = new Set<string>();
  private readonly pendingDownloadPairs = new Set<string>();
  private readonly translations = new Map<string, string>();
  private readonly queuedKeys = new Set<string>();
  private readonly queue: Array<{ entry: TranslatableEntry; source: string; target: string }> = [];

  private targetLang = 'off';
  private status: TranslatorStatusCode;
  private pendingPair: { source: string; target: string } | null = null;
  private downloadPercent: number | null = null;
  private processing = false;
  private generation = 0;
  private inflightAbort: AbortController | null = null;

  constructor(opts: { api?: BrowserTranslatorApi | null; onUpdate?: () => void } = {}) {
    this.api = opts.api === undefined ? resolveBrowserTranslatorApi() : opts.api;
    this.onUpdate = opts.onUpdate ?? (() => {});
    this.status = this.api ? 'off' : 'unsupported';
  }

  get supported(): boolean {
    return this.api !== null;
  }

  get target(): string {
    return this.targetLang;
  }

  getState(): TranslatorUiState {
    return {
      supported: this.api !== null,
      targetLang: this.targetLang,
      status: this.status,
      pendingPair: this.pendingPair ? { ...this.pendingPair } : null,
      downloadPercent: this.downloadPercent,
    };
  }

  getTranslation(entryId: number): string | undefined {
    if (this.targetLang === 'off') return undefined;
    return this.translations.get(`${entryId}:${this.targetLang}`);
  }

  private pairKey(source: string, target: string): string {
    return `${source}->${target}`;
  }

  private setStatus(
    status: TranslatorStatusCode,
    pendingPair: { source: string; target: string } | null = null,
    downloadPercent: number | null = null,
  ): void {
    this.status = status;
    this.pendingPair = pendingPair;
    this.downloadPercent = downloadPercent;
    this.onUpdate();
  }

  private abortAndClearQueue(): void {
    this.inflightAbort?.abort();
    this.inflightAbort = null;
    this.queue.length = 0;
    this.queuedKeys.clear();
  }

  private destroyInstances(): void {
    for (const inst of this.instances.values()) {
      try { inst.destroy?.(); } catch { /* noop */ }
    }
    this.instances.clear();
  }

  private cacheTranslation(entryId: number, target: string, text: string): void {
    const key = `${entryId}:${target}`;
    if (this.translations.has(key)) this.translations.delete(key);
    this.translations.set(key, text);
    while (this.translations.size > MAX_CACHE_ENTRIES) {
      const oldest = this.translations.keys().next().value;
      if (oldest === undefined) break;
      this.translations.delete(oldest);
    }
  }

  async setTarget(
    rawTarget: string,
    existingEntries: readonly TranslatableEntry[] = [],
    hasUserGesture = false,
  ): Promise<void> {
    if (!this.api) {
      this.targetLang = 'off';
      this.setStatus('unsupported');
      return;
    }
    const normalized = rawTarget === 'off' ? 'off' : normalizeTranslateLang(rawTarget);
    const next = normalized !== 'off' && VALID_TARGET_CODES.has(normalized) ? normalized : 'off';
    if (next === this.targetLang && next === 'off') return;

    const gen = ++this.generation;
    this.abortAndClearQueue();
    this.destroyInstances();
    this.unavailablePairs.clear();
    this.pendingDownloadPairs.clear();
    this.targetLang = next;

    if (next === 'off') {
      this.setStatus('off');
      return;
    }

    this.setStatus('checking');

    // Warm up known source languages from existing entries while user gesture is still active.
    const distinctSources: string[] = [];
    for (const entry of existingEntries) {
      const src = normalizeTranslateLang(entry.lang);
      if (src && src !== next && !distinctSources.includes(src)) distinctSources.push(src);
    }

    if (distinctSources.length === 0) {
      this.setStatus('ready');
      return;
    }

    for (const src of distinctSources) {
      if (gen !== this.generation) return;
      await this.ensurePair(src, next, gen, hasUserGesture);
    }
    if (gen !== this.generation) return;

    for (const entry of existingEntries.slice(-30)) {
      this.enqueue(entry);
    }
    if (this.status === 'checking') {
      this.setStatus(this.pendingPair ? 'download-needed' : 'ready', this.pendingPair);
    }
  }

  async requestPairDownload(
    sourceLang: string,
    existingEntries: readonly TranslatableEntry[] = [],
  ): Promise<void> {
    if (!this.api || this.targetLang === 'off') return;
    const src = normalizeTranslateLang(sourceLang);
    const target = this.targetLang;
    if (!src || src === target) return;
    const gen = this.generation;
    this.pendingDownloadPairs.delete(this.pairKey(src, target));
    const inst = await this.ensurePair(src, target, gen, true);
    if (gen !== this.generation) return;
    if (inst) {
      for (const entry of existingEntries.slice(-30)) {
        if (normalizeTranslateLang(entry.lang) === src) this.enqueue(entry);
      }
      this.setStatus('ready');
    }
  }

  enqueue(entry: TranslatableEntry): void {
    if (!this.api || this.targetLang === 'off') return;
    const source = normalizeTranslateLang(entry.lang);
    const target = this.targetLang;
    if (!source || source === target || !entry.text.trim()) return;
    const cacheKey = `${entry.id}:${target}`;
    if (this.translations.has(cacheKey) || this.queuedKeys.has(cacheKey)) return;
    const pair = this.pairKey(source, target);
    if (this.unavailablePairs.has(pair)) return;
    if (this.pendingDownloadPairs.has(pair)) {
      if (!this.pendingPair) this.setStatus('download-needed', { source, target });
      return;
    }

    if (this.queue.length >= MAX_QUEUE_ENTRIES) {
      const dropped = this.queue.shift();
      if (dropped) this.queuedKeys.delete(`${dropped.entry.id}:${dropped.target}`);
    }
    this.queuedKeys.add(cacheKey);
    this.queue.push({ entry, source, target });
    if (!this.processing) void this.drain();
  }

  private async ensurePair(
    source: string,
    target: string,
    gen: number,
    hasUserGesture: boolean,
  ): Promise<BrowserTranslatorInstance | null> {
    if (!this.api) return null;
    const key = this.pairKey(source, target);
    const cached = this.instances.get(key);
    if (cached) return cached;
    if (this.unavailablePairs.has(key)) return null;

    let avail: TranslatorAvailability;
    try {
      avail = await this.api.availability({ sourceLanguage: source, targetLanguage: target });
    } catch {
      if (gen === this.generation) this.setStatus('error');
      return null;
    }
    if (gen !== this.generation) return null;

    if (avail === 'unavailable') {
      this.unavailablePairs.add(key);
      this.setStatus('pair-unavailable', { source, target });
      return null;
    }

    if ((avail === 'downloadable' || avail === 'downloading') && !hasUserGesture) {
      this.pendingDownloadPairs.add(key);
      this.setStatus('download-needed', { source, target });
      return null;
    }

    const controller = new AbortController();
    this.inflightAbort = controller;
    if (avail === 'downloadable' || avail === 'downloading') {
      this.setStatus('downloading', { source, target }, 0);
    }

    try {
      const inst = await this.api.create({
        sourceLanguage: source,
        targetLanguage: target,
        signal: controller.signal,
        monitor: (m) => {
          m.addEventListener('downloadprogress', (ev) => {
            if (gen !== this.generation) return;
            const raw = typeof ev.loaded === 'number'
              ? (ev.total && ev.total > 0 ? ev.loaded / ev.total : ev.loaded)
              : 0;
            const pct = Math.max(0, Math.min(100, Math.round(raw * 100)));
            this.setStatus('downloading', { source, target }, pct);
          });
        },
      });
      if (this.inflightAbort === controller) this.inflightAbort = null;
      if (gen !== this.generation) {
        try { inst.destroy?.(); } catch { /* noop */ }
        return null;
      }
      this.instances.set(key, inst);
      this.pendingDownloadPairs.delete(key);
      this.setStatus('ready');
      return inst;
    } catch (err) {
      if (this.inflightAbort === controller) this.inflightAbort = null;
      if (gen !== this.generation) return null;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        this.pendingDownloadPairs.add(key);
        this.setStatus('download-needed', { source, target });
      } else if (name !== 'AbortError') {
        this.setStatus('error');
      }
      return null;
    }
  }

  private async drain(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    const gen = this.generation;
    try {
      while (this.queue.length > 0 && gen === this.generation) {
        const job = this.queue.shift()!;
        const cacheKey = `${job.entry.id}:${job.target}`;
        this.queuedKeys.delete(cacheKey);
        if (this.translations.has(cacheKey)) continue;

        const inst = await this.ensurePair(job.source, job.target, gen, false);
        if (gen !== this.generation || !inst) continue;

        const controller = new AbortController();
        this.inflightAbort = controller;
        try {
          const translated = cleanTranslatedText(
            await inst.translate(job.entry.text, { signal: controller.signal }),
          );
          if (this.inflightAbort === controller) this.inflightAbort = null;
          if (gen !== this.generation) return;
          if (translated) {
            this.cacheTranslation(job.entry.id, job.target, translated);
            this.onUpdate();
          }
        } catch (err) {
          if (this.inflightAbort === controller) this.inflightAbort = null;
          if (gen !== this.generation) return;
          const name = err instanceof Error ? err.name : '';
          if (name !== 'AbortError') {
            this.setStatus('error');
          }
        }
      }
    } finally {
      this.processing = false;
      if (this.queue.length > 0 && gen === this.generation) {
        void this.drain();
      }
    }
  }

  clear(): void {
    this.generation++;
    this.abortAndClearQueue();
    this.translations.clear();
    if (this.api && this.targetLang !== 'off') {
      this.setStatus(this.pendingPair ? 'download-needed' : 'ready', this.pendingPair);
    }
  }

  dispose(): void {
    this.generation++;
    this.abortAndClearQueue();
    this.destroyInstances();
    this.translations.clear();
    this.unavailablePairs.clear();
    this.pendingDownloadPairs.clear();
    this.targetLang = 'off';
    this.status = this.api ? 'off' : 'unsupported';
    this.pendingPair = null;
    this.downloadPercent = null;
  }
}
