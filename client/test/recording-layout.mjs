import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/recording-library.css', import.meta.url), 'utf8');

test('recording filters start stacked and only share a row when the library has room at the current text size', () => {
  const base = css.split('@container')[0];
  assert.match(base, /#library-filters\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/);
  assert.match(base, /#library-filters > div\s*\{[^}]*min-inline-size:\s*0;/);
  assert.match(base, /#library-filters input\s*\{[^}]*max-inline-size:\s*100%;/);
  const steps = [...css.matchAll(/@container library \(min-width: (\d+)em\)\s*\{\s*#library-filters \{([^}]+)\}/g)];
  assert.deepEqual(steps.map(step => (step[2].match(/minmax\(0,/g) ?? []).length), [2, 3]);
  assert.ok(Number(steps[0][1]) < Number(steps[1][1]));
});

test('long Drive selections wrap with the original native picker still labelled and keyboard accessible', () => {
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['storage-mode', 'drive-folder-choice']) {
    assert.ok(html.includes(`<label for="${id}"`));
    assert.ok(html.includes(`<select id="${id}"`));
    assert.ok(html.includes(`id="${id}-text" aria-hidden="true"`));
  }
  const picker = readFileSync(new URL('../src/wrapping-select.css', import.meta.url), 'utf8');
  assert.match(picker, /\.wrapping-select:focus-within/);
  assert.match(picker, /\.wrapping-select [^{]*\{[^}]*overflow-wrap: anywhere/);
});

test('a long localized Drive badge can wrap inside the admin configuration card', () => {
  const styles = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(styles, /\.config-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/);
  assert.match(styles, /\.config-row:has\(\.live-badge, \.warn-badge\)\s*\{[^}]*flex-wrap:\s*wrap;/);
  assert.match(styles, /\.config-row > :is\(\.live-badge, \.warn-badge\)\s*\{[^}]*white-space:\s*normal;/);
});
