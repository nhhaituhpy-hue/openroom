#!/usr/bin/env node
// Downloads self-hosted TinyASR browser WASM and INT4 model packs (Apache-2.0)
// into client/public/asr/ and writes manifest.json with SHA-256 digests.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_BASE = 'https://raw.githubusercontent.com/dkaraush/tinyasr/39021c5/web';
const MODEL_BASE = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models';

const WASM_FILES = ['tinyasr.wasm', 'tinyasr-relaxed.wasm'];
const CORE_FILES = ['silero_vad.onnx.gz', 'tinypar.tpar.gz'];
const PACK_MAP = {
  vi: 'vi.tzf.gz',
  en: 'en-ru-uk.tzf.gz',
  ru: 'en-ru-uk.tzf.gz',
  uk: 'en-ru-uk.tzf.gz',
  ja: 'ja.tzf.gz',
  ko: 'ko.tzf.gz',
  zh: 'zh.tzf.gz',
  fr: 'fr-de.tzf.gz',
  de: 'fr-de.tzf.gz',
  es: 'en-es-it-pt.tzf.gz',
  it: 'en-es-it-pt.tzf.gz',
  pt: 'en-es-it-pt.tzf.gz',
  th: 'th-lo.tzf.gz',
  lo: 'th-lo.tzf.gz',
  id: 'id-ms.tzf.gz',
  ms: 'id-ms.tzf.gz',
};

function parseArgs(argv) {
  let outDir = path.join(ROOT, 'client', 'public', 'asr');
  let packsArg = 'vi,en';
  let force = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) outDir = path.resolve(argv[++i]);
    else if (arg === '--packs' && argv[i + 1]) packsArg = argv[++i];
    else if (arg === '--force') force = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/fetch-tinyasr-assets.mjs [--packs vi,en,ja,ko,zh] [--out dir] [--force]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  const requested = packsArg.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const packFiles = [];
  for (const code of requested) {
    const file = PACK_MAP[code];
    if (!file) throw new Error(`Unsupported pack code "${code}". Supported: ${Object.keys(PACK_MAP).join(', ')}`);
    if (!packFiles.includes(file)) packFiles.push(file);
  }
  if (!packFiles.length) throw new Error('At least one language pack is required');
  return { outDir, packFiles, force };
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function fetchAsset(url, dest, existing, force) {
  if (!force && existing && fs.existsSync(dest)) {
    const buf = fs.readFileSync(dest);
    const digest = sha256(buf);
    if (buf.byteLength === existing.size && digest === existing.sha256) {
      console.log(`skip ${path.basename(dest)} (${buf.byteLength} bytes, sha256 ok)`);
      return existing;
    }
  }
  console.log(`fetch ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.byteLength) throw new Error(`Empty response from ${url}`);
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
  const entry = { file: path.basename(dest), size: buf.byteLength, sha256: sha256(buf) };
  console.log(`saved ${entry.file} (${entry.size} bytes)`);
  return entry;
}

async function main() {
  const { outDir, packFiles, force } = parseArgs(process.argv.slice(2));
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, 'manifest.json');
  const prevByFile = new Map();
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const group of [prev.wasm, prev.core, prev.packs]) {
        if (Array.isArray(group)) {
          for (const item of group) if (item?.file) prevByFile.set(item.file, item);
        }
      }
    } catch {
      /* ignore corrupt prior manifest and refresh */
    }
  }

  const wasm = [];
  for (const file of WASM_FILES) {
    wasm.push(await fetchAsset(`${WASM_BASE}/${file}`, path.join(outDir, file), prevByFile.get(file), force));
  }
  const core = [];
  for (const file of CORE_FILES) {
    core.push(await fetchAsset(`${MODEL_BASE}/${file}`, path.join(outDir, file), prevByFile.get(file), force));
  }
  const packs = [];
  for (const file of packFiles) {
    packs.push(await fetchAsset(`${MODEL_BASE}/${file}`, path.join(outDir, file), prevByFile.get(file), force));
  }

  const manifest = {
    version: 1,
    source: {
      wasmCommit: '39021c5',
      modelsRepo: 'TelegramMessenger/TinyASR',
    },
    wasm,
    core,
    packs,
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${manifestPath} (${wasm.length} wasm, ${core.length} core, ${packs.length} packs)`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
