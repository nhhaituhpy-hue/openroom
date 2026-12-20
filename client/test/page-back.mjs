import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'vite';
import { fileURLToPath } from 'node:url';

const html = page => readFileSync(new URL(`../${page}.html`, import.meta.url), 'utf8');
test('each functional view has a labelled Back button, except setup and the meeting', () => {
  const admin = html('admin');
  const [setup, login, dashboard] = admin.split(/id="(?:login|dash)-view"/);
  for (const view of [login, dashboard, html('home'), html('calendar'), html('schedule')]) {
    assert.equal(view.match(/data-page-back/g)?.length, 1);
    assert.match(view, /<button type="button"[^>]*data-page-back>.*data-icon="arrow-left".*data-i18n="page.back".*<\/button>/);
  }
  assert.doesNotMatch(setup + html('index'), /data-page-back/);
});

// Bundle in memory so Node sees the same extensionless date helpers as Vite.
const origin = 'https://class.example:8443';
async function loadBack() {
  const [bundle] = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/page-back.ts', formats: ['es'] } },
  });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);
}

test('Back preserves only exact internal routes and valid civil dates', async () => {
  const { safeRoute } = await loadBack();
  for (const route of ['/', '/admin', '/home', '/calendar', '/schedule?month=2026-12', '/calendar?day=2028-02-29']) {
    assert.equal(safeRoute(origin + route, origin), route);
  }
  for (const value of ['https://class.example/home', 'https://other.example/', '//elsewhere.example/admin',
    'https://name@class.example:8443/home', '/?invite=example', '/?room=example', '/api/auth/oidc/start',
    '/admin?code=x', '/home?edit=example', '/schedule#key', '/calendar?day=2026-12-12&state=x',
    '/schedule?month=2026-13', '/calendar?day=2026-02-29', '/other', '/calendar?day=2026-01-01&day=2026-01-02']) {
    assert.equal(safeRoute(value, origin), null, value);
  }
});

test('Back uses only the immediate entry; a redacted URL needs matching entry state', async () => {
  const { backTarget } = await loadBack();
  const current = new URL('/calendar?day=2026-12-20', origin);
  const fallback = '/calendar?month=2026-12';
  const previous = { id: 'prior', key: 'k', url: origin + '/home' };
  assert.deepEqual(backTarget(current, previous), { path: '/home', key: 'k' });
  const redacted = { ...previous, url: null, getState: () => ({ id: 'prior', path: '/calendar?day=2026-12-19' }) };
  assert.deepEqual(backTarget(current, redacted), { path: '/calendar?day=2026-12-19', key: 'k' });
  for (const entry of [undefined, { ...redacted, id: 'copy' }, { ...redacted, url: origin + '/?invite=x' },
    { ...previous, url: current.href }, { ...previous, url: 'https://other.example/admin' }]) {
    assert.deepEqual(backTarget(current, entry), { path: fallback });
  }
  for (const path of ['/calendar', '/calendar?day=2026-02-29', '/admin', '/home', '/schedule']) {
    assert.deepEqual(backTarget(new URL(path, origin)), { path: path.startsWith('/calendar') ? '/admin' : '/' });
  }
});
