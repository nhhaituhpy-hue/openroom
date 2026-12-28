import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Every message the interface can show exists in both languages.
test('the interface strings exist in English and Vietnamese', () => {
  const source = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  const en = source.slice(source.indexOf('  en: {'), source.indexOf('  vi: {'));
  const vi = source.slice(source.indexOf('  vi: {'));
  const keys = (block) => [...block.matchAll(/^\s*'([^']+)':/gm)].map((m) => m[1]);
  const missingVi = keys(en).filter((key) => !keys(vi).includes(key));
  const missingEn = keys(vi).filter((key) => !keys(en).includes(key));
  assert.deepEqual(missingVi, [], 'Vietnamese is missing');
  assert.deepEqual(missingEn, [], 'English is missing');
  // no empty translation
  for (const block of [en, vi]) {
    for (const [, key, value] of block.matchAll(/^\s*'([^']+)': '(.*)',$/gm)) {
      assert.ok(value.trim().length > 0, `${key} is empty`);
    }
  }
});
