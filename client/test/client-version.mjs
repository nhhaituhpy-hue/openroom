import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { build } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));

async function buildLabel(extraCss = '') {
  const { output } = await build({
    root: fileURLToPath(new URL('../', import.meta.url)),
    logLevel: 'error',
    build: { write: false },
    plugins: [{
      name: 'test-style-change', enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/style.css')) return code + extraCss;
      },
    }],
  });
  const html = output.find(file => file.fileName === 'index.html').source;
  const labels = [...html.matchAll(/<a class="client-version"\s+([^>]+)>([^<]+)<\/a>/g)];
  assert.equal(labels.length, 1, 'one client build link on the join page');
  const [, attributes, label] = labels[0];
  assert.match(attributes, /\bhref="https:\/\/github\.com\/nhhaituhpy-hue\/openroom"/);
  assert.match(attributes, /\btarget="_blank"/);
  assert.match(attributes, /\brel="noopener noreferrer"/);
  assert.equal(label.split(' · ')[0], `v${version}`);
  assert.match(label, / · [a-f0-9]{8}$/);
  assert.ok(labels[0].index < html.indexOf('data-lang-toggle'));
  return label;
}

test('join screen identifies the packaged client even when only styles change', async () => {
  const label = await buildLabel();
  assert.equal(await buildLabel(), label, 'identical rebuilds keep the same ID');
  assert.notEqual(await buildLabel('\nbody { --test-change: 1; }'), label);
});
