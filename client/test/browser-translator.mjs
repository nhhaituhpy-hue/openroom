import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BrowserCaptionTranslator,
  TRANSLATE_LANGUAGES,
  isBrowserTranslatorSupported,
  normalizeTranslateLang,
} from '../src/browser-translator.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('normalizeTranslateLang and feature detection handle BCP-47 tags safely', () => {
  assert.ok(TRANSLATE_LANGUAGES.length >= 10);
  assert.equal(normalizeTranslateLang('vi-VN'), 'vi');
  assert.equal(normalizeTranslateLang('en_US'), 'en');
  assert.equal(normalizeTranslateLang('ZH-Hant'), 'zh');
  assert.equal(normalizeTranslateLang('off'), '');
  assert.equal(normalizeTranslateLang('12345'), '');

  assert.equal(isBrowserTranslatorSupported({}), false);
  assert.equal(
    isBrowserTranslatorSupported({ Translator: { availability: async () => 'available', create: async () => ({}) } }),
    true,
  );
});

test('unsupported browsers report unsupported cleanly and never throw on setTarget/enqueue', async () => {
  const tr = new BrowserCaptionTranslator({ api: null });
  assert.equal(tr.supported, false);
  assert.equal(tr.getState().status, 'unsupported');
  await tr.setTarget('en', [{ id: 1, lang: 'vi', text: 'Xin chào' }], true);
  assert.equal(tr.target, 'off');
  assert.equal(tr.getState().status, 'unsupported');
  tr.enqueue({ id: 1, lang: 'vi', text: 'Xin chào' });
  assert.equal(tr.getTranslation(1), undefined);
});

test('sequential FIFO translation skips same-language lines, caches results, and sanitizes output', async () => {
  const order = [];
  let active = 0;
  let maxConcurrent = 0;
  let created = 0;
  let destroyed = 0;
  const api = {
    availability: async ({ sourceLanguage, targetLanguage }) =>
      sourceLanguage === 'vi' && targetLanguage === 'en' ? 'available' : 'unavailable',
    create: async () => {
      created++;
      return {
        translate: async (input) => {
          active++;
          maxConcurrent = Math.max(maxConcurrent, active);
          order.push(input);
          await new Promise((r) => setTimeout(r, 10));
          active--;
          return `[EN]\u202e ${input}  `;
        },
        destroy: () => {
          destroyed++;
        },
      };
    },
  };

  let updates = 0;
  const tr = new BrowserCaptionTranslator({ api, onUpdate: () => updates++ });
  const firstEntry = { id: 1, lang: 'vi', text: 'Xin chào' };
  const sameLangEntry = { id: 2, lang: 'en-US', text: 'Already English' };
  const secondEntry = { id: 3, lang: 'vi', text: 'Hẹn gặp lại' };

  await tr.setTarget('en', [], true);
  assert.equal(tr.getState().status, 'ready');

  tr.enqueue(firstEntry);
  tr.enqueue(sameLangEntry);
  tr.enqueue(secondEntry);
  // Duplicate enqueue is ignored.
  tr.enqueue(firstEntry);

  await new Promise((r) => setTimeout(r, 60));

  assert.equal(created, 1);
  assert.equal(maxConcurrent, 1, 'must translate sequentially');
  assert.deepEqual(order, ['Xin chào', 'Hẹn gặp lại']);
  assert.equal(tr.getTranslation(1), '[EN] Xin chào');
  assert.equal(tr.getTranslation(2), undefined, 'same-language entries are not translated');
  assert.equal(tr.getTranslation(3), '[EN] Hẹn gặp lại');
  assert.equal(firstEntry.text, 'Xin chào', 'original entry text is never mutated');
  assert.ok(updates >= 2);

  tr.dispose();
  assert.equal(destroyed, 1);
  assert.equal(tr.target, 'off');
  assert.equal(tr.getTranslation(1), undefined);
});

test('downloadable pairs require user gesture, report progress on click, and translate queued history', async () => {
  let installed = false;
  const progressEvents = [];
  const api = {
    availability: async () => (installed ? 'available' : 'downloadable'),
    create: async ({ monitor }) => {
      const listeners = [];
      monitor?.({
        addEventListener: (type, fn) => {
          if (type === 'downloadprogress') listeners.push(fn);
        },
      });
      for (const fn of listeners) fn({ loaded: 0.5 });
      await new Promise((r) => setTimeout(r, 5));
      for (const fn of listeners) fn({ loaded: 1 });
      installed = true;
      return {
        translate: async (input) => `VI:${input}`,
        destroy: () => {},
      };
    },
  };

  const seenStates = [];
  const tr = new BrowserCaptionTranslator({
    api,
    onUpdate: () => {
      const st = tr.getState();
      seenStates.push(st.status);
      if (st.status === 'downloading') progressEvents.push(st.downloadPercent);
    },
  });

  await tr.setTarget('vi', [], true);
  // New speaker speaks Japanese later without user gesture -> must ask for download button click.
  const entry = { id: 10, lang: 'ja', text: 'こんにちは' };
  tr.enqueue(entry);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(tr.getState().status, 'download-needed');
  assert.deepEqual(tr.getState().pendingPair, { source: 'ja', target: 'vi' });
  assert.equal(tr.getTranslation(10), undefined);

  // User clicks download button -> supplies user gesture and translates existing entries.
  await tr.requestPairDownload('ja', [entry]);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(seenStates.includes('downloading'));
  assert.ok(progressEvents.includes(50) && progressEvents.includes(100));
  assert.equal(tr.getState().status, 'ready');
  assert.equal(tr.getTranslation(10), 'VI:こんにちは');
});

test('switching target language aborts stale work and destroys old instances', async () => {
  const gate = deferred();
  let aborted = false;
  let destroyed = 0;
  const api = {
    availability: async () => 'available',
    create: async () => ({
      translate: async (input, opts) => {
        opts?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        await gate.promise;
        return `STALE:${input}`;
      },
      destroy: () => {
        destroyed++;
      },
    }),
  };

  const tr = new BrowserCaptionTranslator({ api });
  await tr.setTarget('en', [], true);
  tr.enqueue({ id: 42, lang: 'vi', text: 'Câu cũ' });
  await new Promise((r) => setTimeout(r, 15));

  await tr.setTarget('off', [], true);
  gate.resolve();
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(aborted, true);
  assert.equal(destroyed, 1);
  assert.equal(tr.getTranslation(42), undefined);
});

test('browser translator uses zero network calls and keeps HTML/i18n wiring clean', () => {
  const src = read('src/browser-translator.ts');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(src), 'browser translator must stay 100% on-device');

  const indexHtml = read('index.html');
  for (const id of ['asr-translate-box', 'asr-translate-lang', 'asr-translate-status', 'asr-translate-download']) {
    assert.ok(indexHtml.includes(`id="${id}"`), `missing #${id}`);
  }

  const [en, vi] = read('src/i18n.ts').split('  vi: {');
  for (const key of [
    'asr.translateLabel',
    'asr.translateOff',
    'asr.translate.unsupported',
    'asr.translate.checking',
    'asr.translate.ready',
    'asr.translate.downloading',
    'asr.translate.downloadNeeded',
    'asr.translate.downloadBtn',
    'asr.translate.unavailable',
    'asr.translate.error',
  ]) {
    assert.ok(en.includes(`'${key}':`), `missing EN key ${key}`);
    assert.ok(vi.includes(`'${key}':`), `missing VI key ${key}`);
  }
});
