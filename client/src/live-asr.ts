import { extractWorkerEvents, languagePackFor, type ExtractedCommit } from './tinyasr-catalog';

const CACHE_NAME = 'openroom-tinyasr-v1';
const PARTIAL_THROTTLE_MS = 250;
const STOP_TIMEOUT_MS = 1500;
const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 0, 253,
  15, 65, 0, 253, 15, 253, 130, 2, 11,
]);

type ManifestEntry = { file: string; size: number; sha256?: string };
type AsrManifest = {
  version: number;
  wasm: ManifestEntry[];
  core: ManifestEntry[];
  packs: ManifestEntry[];
};

export interface LiveTinyAsrCallbacks {
  onStatus: (status: string) => void;
  onPartial: (text: string, lang: string) => void;
  onCommit: (commit: ExtractedCommit, lang: string) => void;
  onError: (message: string) => void;
}

const WORKER_SOURCE = `
let MEM = null;
let x = null;
const models = Object.create(null);
const BEAM = 1;
let S = 0, M = 0, vad = null, para = null;

const mem = () => new Uint8Array(MEM.buffer);
function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}
function cstr(s) {
  return put(new TextEncoder().encode(s + "\\0"));
}
function free(pair) {
  x.tinyasr_dealloc(pair[0], pair[1]);
}
function withPcm(a, fn) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return fn(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}
function loadModel(file, buf) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  mem()[err] = 0;
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const reason = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(reason || ("could not load " + file));
  if (para && typeof x.tinyasr_set_para === "function") {
    const pb = put(para);
    const pe = x.tinyasr_alloc(256);
    x.tinyasr_set_para(m, pb[0], pb[1], pe, 256);
    free(pb);
    x.tinyasr_dealloc(pe, 256);
  }
  models[file] = m;
}
function stopSession() {
  if (!S) return;
  const raw = x.tinyasr_session_finish(S);
  if (raw) {
    const parsed = JSON.parse(str(raw) || "[]");
    postMessage({ type: "events", ev: parsed });
  }
  x.tinyasr_session_free(S);
  S = 0;
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      para = m.para ? new Uint8Array(m.para) : null;
      const mod = new WebAssembly.Module(m.wasm);
      const inst = new WebAssembly.Instance(mod, { env: { now: () => performance.now() / 1000 } });
      x = inst.exports;
      MEM = x.memory;
      postMessage({ type: "ready" });
    } else if (m.type === "model") {
      loadModel(m.file, m.buf);
      postMessage({ type: "loaded", file: m.file });
    } else if (m.type === "start") {
      stopSession();
      M = models[m.file];
      if (!M) throw new Error("model not loaded");
      const l = cstr(m.lang);
      const err = x.tinyasr_alloc(512);
      mem()[err] = 0;
      const ptr = x.tinyasr_session_new(M, l[0], x.tinyasr_clock(), BEAM, 0, err, 512);
      const reason = str(err);
      free(l);
      x.tinyasr_dealloc(err, 512);
      if (!ptr) throw new Error(reason || "could not start recognition");
      S = ptr;
      if (m.roomName && typeof x.tinyasr_session_set_context === "function") {
        const ctx = cstr(String(m.roomName).slice(0, 120));
        x.tinyasr_session_set_context(S, ctx[0], 0, 0, 0);
        free(ctx);
      }
      postMessage({ type: "started", lang: m.lang });
    } else if (m.type === "audio") {
      if (!S) return;
      const raw = withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length));
      if (raw) {
        const parsed = JSON.parse(str(raw) || "[]");
        if (parsed.length) postMessage({ type: "events", ev: parsed });
      }
    } else if (m.type === "stop") {
      stopSession();
      postMessage({ type: "stopped" });
    }
  } catch (err) {
    postMessage({ type: "error", text: err && err.message ? String(err.message) : String(err) });
  }
};
`;

const WORKLET_SOURCE = `
class OpenRoomResampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.o = [];
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch || !ch.length) return true;
    const r = this.r, n = ch.length, x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? ch[j - 1] : this.p;
      const b = ch[j];
      const d = j + 1 < n ? ch[j + 1] : ch[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const f = t - k;
      const a = k < 0 ? this.q : x[k];
      this.o.push(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = ch[n - 1];
    this.q = x[n - 1];
    if (this.o.length >= 640) {
      const out = Float32Array.from(this.o);
      this.o = [];
      this.port.postMessage(out, [out.buffer]);
    }
    return true;
  }
}
registerProcessor("openroom-resampler", OpenRoomResampler);
`;

async function maybeGunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser lacks gzip DecompressionStream');
  }
  return new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).arrayBuffer();
}

function supportsRelaxedSimd(): boolean {
  try {
    return typeof WebAssembly !== 'undefined' && WebAssembly.validate(RELAXED_SIMD_PROBE);
  } catch {
    return false;
  }
}

export class LiveTinyAsr {
  private worker: Worker | null = null;
  private workerReady = false;
  private manifest: AsrManifest | null = null;
  private readonly loadedModels = new Set<string>();
  private readonly pendingLoads = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  private readyPromise: Promise<void> | null = null;
  private readonly packPromises = new Map<string, Promise<string>>();
  private pendingReady: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private pendingStop: (() => void) | null = null;
  private pendingStart: { resolve: () => void; reject: (e: Error) => void } | null = null;

  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private muteNode: GainNode | null = null;
  private workletUrl: string | null = null;

  private activeLang = '';
  private running = false;
  private opEpoch = 0;
  private lastPartialSentAt = 0;
  private lastPartialText = '';
  private readonly cb: LiveTinyAsrCallbacks;

  constructor(callbacks: LiveTinyAsrCallbacks) {
    this.cb = callbacks;
  }

  get isRunning(): boolean {
    return this.running;
  }

  private async fetchManifest(): Promise<AsrManifest> {
    if (this.manifest) return this.manifest;
    const res = await fetch('/asr/manifest.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('missing-assets');
    const data = (await res.json()) as AsrManifest;
    if (!data || data.version !== 1 || !Array.isArray(data.wasm) || !Array.isArray(data.core) || !Array.isArray(data.packs)) {
      throw new Error('missing-assets');
    }
    this.manifest = data;
    return data;
  }

  private async fetchCached(file: string, expectedBytes?: number, progressLabel?: string): Promise<ArrayBuffer> {
    const url = `/asr/${file}`;
    let cache: Cache | null = null;
    try {
      if (typeof caches !== 'undefined') cache = await caches.open(CACHE_NAME);
    } catch {
      cache = null;
    }
    if (cache) {
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        return hit.arrayBuffer();
      }
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status === 404 ? 'missing-pack' : `http-${res.status}`);
    const total = Number(res.headers.get('content-length')) || expectedBytes || 0;
    let buf: ArrayBuffer;
    if (res.body && progressLabel) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
        this.cb.onStatus(`${progressLabel} ${pct}%`);
      }
      const merged = new Uint8Array(received);
      let off = 0;
      for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
      }
      buf = merged.buffer;
    } else {
      buf = await res.arrayBuffer();
    }
    if (cache) {
      try {
        await cache.put(url, new Response(buf.slice(0), { headers: { 'content-type': 'application/octet-stream' } }));
      } catch {
        /* storage quota full; continue using in-memory buffer */
      }
    }
    return buf;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const blobUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
    const w = new Worker(blobUrl);
    const release = () => URL.revokeObjectURL(blobUrl);
    w.addEventListener('message', release, { once: true });
    w.addEventListener('error', release, { once: true });
    w.onmessage = (ev) => this.handleWorkerMessage(ev.data);
    w.onerror = (ev) => {
      const msg = ev.message || 'ASR worker error';
      this.pendingReady?.reject(new Error(msg));
      this.pendingReady = null;
      this.pendingStart?.reject(new Error(msg));
      this.pendingStart = null;
      for (const p of this.pendingLoads.values()) p.reject(new Error(msg));
      this.pendingLoads.clear();
      this.cb.onError(msg);
    };
    this.worker = w;
    return w;
  }

  private handleWorkerMessage(msg: any): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') {
      this.workerReady = true;
      this.pendingReady?.resolve();
      this.pendingReady = null;
    } else if (msg.type === 'loaded') {
      this.loadedModels.add(msg.file);
      const pending = this.pendingLoads.get(msg.file);
      if (pending) {
        this.pendingLoads.delete(msg.file);
        pending.resolve();
      }
    } else if (msg.type === 'started') {
      this.pendingStart?.resolve();
      this.pendingStart = null;
    } else if (msg.type === 'stopped') {
      const done = this.pendingStop;
      this.pendingStop = null;
      if (this.lastPartialText) {
        this.lastPartialText = '';
        this.cb.onPartial('', this.activeLang);
      }
      done?.();
    } else if (msg.type === 'events') {
      const extracted = extractWorkerEvents(msg.ev);
      if (extracted.commits.length) {
        this.lastPartialText = '';
        for (const c of extracted.commits) this.cb.onCommit(c, this.activeLang);
      }
      if (extracted.hasPartial) {
        const now = performance.now();
        if (!extracted.partialText) {
          if (this.lastPartialText) {
            this.lastPartialText = '';
            this.cb.onPartial('', this.activeLang);
          }
        } else if (extracted.partialText !== this.lastPartialText && now - this.lastPartialSentAt >= PARTIAL_THROTTLE_MS) {
          this.lastPartialSentAt = now;
          this.lastPartialText = extracted.partialText;
          this.cb.onPartial(extracted.partialText, this.activeLang);
        }
      }
    } else if (msg.type === 'error') {
      const err = new Error(String(msg.text || 'ASR error'));
      this.pendingReady?.reject(err);
      this.pendingReady = null;
      this.pendingStart?.reject(err);
      this.pendingStart = null;
      for (const p of this.pendingLoads.values()) p.reject(err);
      this.pendingLoads.clear();
      this.cb.onError(err.message);
    }
  }

  private ensureReady(): Promise<void> {
    if (this.workerReady) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;
    const promise = (async () => {
      const manifest = await this.fetchManifest();
      const wantRelaxed = supportsRelaxedSimd() && manifest.wasm.some((w) => w.file === 'tinyasr-relaxed.wasm');
      const wasmFile = wantRelaxed ? 'tinyasr-relaxed.wasm' : 'tinyasr.wasm';
      const wasmEntry = manifest.wasm.find((w) => w.file === wasmFile) ?? manifest.wasm[0];
      const vadEntry = manifest.core.find((c) => c.file.startsWith('silero_vad'));
      const paraEntry = manifest.core.find((c) => c.file.startsWith('tinypar'));
      if (!wasmEntry || !vadEntry) throw new Error('missing-assets');

      this.cb.onStatus('loading-engine');
      const [wasmBuf, vadGz, paraGz] = await Promise.all([
        this.fetchCached(wasmEntry.file, wasmEntry.size),
        this.fetchCached(vadEntry.file, vadEntry.size),
        paraEntry ? this.fetchCached(paraEntry.file, paraEntry.size).catch(() => null) : Promise.resolve(null),
      ]);
      const vadBuf = await maybeGunzip(vadGz);
      const paraBuf = paraGz ? await maybeGunzip(paraGz) : null;
      const worker = this.ensureWorker();
      await new Promise<void>((resolve, reject) => {
        this.pendingReady = { resolve, reject };
        const transfers: Transferable[] = [wasmBuf, vadBuf];
        if (paraBuf) transfers.push(paraBuf);
        worker.postMessage({ type: 'init', wasm: wasmBuf, vad: vadBuf, para: paraBuf }, transfers);
      });
    })().catch((err) => {
      this.readyPromise = null;
      throw err;
    });
    this.readyPromise = promise;
    return promise;
  }

  private async ensurePack(langCode: string): Promise<string> {
    const pack = languagePackFor(langCode);
    if (!pack) throw new Error('unsupported-lang');
    const manifest = await this.fetchManifest();
    const entry = manifest.packs.find((p) => p.file === pack.file);
    if (!entry) throw new Error('missing-pack');
    if (this.loadedModels.has(pack.file)) return pack.file;
    const inflight = this.packPromises.get(pack.file);
    if (inflight) return inflight;

    const promise = (async () => {
      this.cb.onStatus(`downloading:${pack.code}`);
      const gz = await this.fetchCached(entry.file, entry.size, `Downloading ${pack.code}`);
      this.cb.onStatus(`loading:${pack.code}`);
      const raw = await maybeGunzip(gz);
      const worker = this.ensureWorker();
      await new Promise<void>((resolve, reject) => {
        this.pendingLoads.set(pack.file, { resolve, reject });
        worker.postMessage({ type: 'model', file: pack.file, buf: raw }, [raw]);
      });
      return pack.file;
    })().finally(() => {
      this.packPromises.delete(pack.file);
    });
    this.packPromises.set(pack.file, promise);
    return promise;
  }

  // Attaches to an existing live mic track. Never calls getUserMedia().
  async start(track: MediaStreamTrack, langCode: string, roomName: string): Promise<void> {
    if (track.readyState !== 'live') return;
    await this.stop(false);
    const epoch = ++this.opEpoch;
    const stale = () => epoch !== this.opEpoch || track.readyState !== 'live';
    await this.ensureReady();
    if (stale()) return;
    const file = await this.ensurePack(langCode);
    if (stale()) return;
    this.activeLang = langCode;
    const worker = this.ensureWorker();
    await new Promise<void>((resolve, reject) => {
      this.pendingStart = { resolve, reject };
      worker.postMessage({ type: 'start', file, lang: langCode, roomName });
    });
    if (stale()) {
      this.worker?.postMessage({ type: 'stop' });
      return;
    }
    // Build Web Audio graph to resample the existing mic track to 16 kHz mono Float32.
    const ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } catch (err) {
      URL.revokeObjectURL(url);
      await ctx.close().catch(() => {});
      this.worker?.postMessage({ type: 'stop' });
      throw err;
    }
    if (stale()) {
      URL.revokeObjectURL(url);
      await ctx.close().catch(() => {});
      this.worker?.postMessage({ type: 'stop' });
      return;
    }
    this.audioCtx = ctx;
    this.workletUrl = url;
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const node = new AudioWorkletNode(ctx, 'openroom-resampler');
    node.port.onmessage = (ev) => {
      if (!this.running || !this.worker) return;
      const pcm = ev.data as Float32Array;
      this.worker.postMessage({ type: 'audio', x: pcm }, [pcm.buffer]);
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    this.sourceNode = src;
    this.workletNode = node;
    this.muteNode = mute;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
      if (stale()) {
        await this.stop(false);
        return;
      }
    }
    this.running = true;
    this.cb.onStatus('listening');
  }

  async stop(flush: boolean): Promise<void> {
    this.opEpoch++;
    const wasRunning = this.running;
    this.running = false;
    try { this.sourceNode?.disconnect(); } catch { /* noop */ }
    try { this.workletNode?.disconnect(); } catch { /* noop */ }
    try { this.muteNode?.disconnect(); } catch { /* noop */ }
    this.sourceNode = null;
    this.workletNode = null;
    this.muteNode = null;
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      await ctx.close().catch(() => {});
    }
    if (wasRunning && this.worker) {
      if (flush) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            if (this.pendingStop === done) this.pendingStop = null;
            resolve();
          }, STOP_TIMEOUT_MS);
          const done = () => {
            window.clearTimeout(timer);
            resolve();
          };
          this.pendingStop = done;
          this.worker?.postMessage({ type: 'stop' });
        });
      } else {
        this.worker.postMessage({ type: 'stop' });
      }
    }
    this.cb.onStatus('idle');
  }

  dispose(): void {
    this.opEpoch++;
    void this.stop(false);
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.readyPromise = null;
    this.packPromises.clear();
    this.loadedModels.clear();
  }
}
