import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exercise the actual view and translations with the page's IDs and a controlled clock.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/record-guard-view.ts', formats: ['es'] } },
});
globalThis.localStorage = { getItem: () => 'en' };
const { RecordingGuardView } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);

test('an expired action cannot extend a later run; visibility return stops once and leave clears the login timer', () => {
  const nodes = new Map();
  const get = selector => {
    assert.ok(html.includes(`id="${selector.slice(1)}"`), selector);
    if (!nodes.has(selector)) nodes.set(selector, { close() {}, focus() {} });
    return nodes.get(selector);
  };
  const events = new Map();
  const listen = (name, callback) => events.set(name, callback);
  let tick;
  globalThis.document = { querySelector: get, addEventListener: listen };
  globalThis.window = { addEventListener: listen, setInterval(fn) { tick = fn; return 1; }, clearInterval() { tick = undefined; } };
  const stops = [];
  const view = new RecordingGuardView(reason => { stops.push(reason); view.clear(); });
  let now = 0;
  view.now = () => now;
  view.join(12 * 3600_000, 0);
  assert.equal(get('#record-guard').hidden, true);
  assert.ok(view.start(false));
  now += 115 * 60_000;
  tick();
  assert.equal(get('#record-guard-time').textContent, '05:00');
  const oldAction = get('#record-extend').onclick;
  view.clear();
  assert.equal(get('#record-guard').hidden, true);
  assert.ok(view.start(false));
  now += 115 * 60_000;
  tick();
  oldAction();
  now += 5 * 60_000;
  events.get('visibilitychange')();
  events.get('pageshow')();
  assert.deepEqual(stops, ['duration']);
  assert.equal(get('#record-guard').hidden, true);
  view.leave();
  assert.equal(tick, undefined);
});
