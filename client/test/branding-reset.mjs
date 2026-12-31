import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exercise the actual consumer of the public branding reply, including a
// successful reset in the same document. No admin or network access required.
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/branding.ts', formats: ['es'] } },
});
const { applyBranding } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);

test('switching and resetting an organisation restores the original label, icon and theme only', t => {
  const saved = globalThis.document;
  t.after(() => { if (saved) globalThis.document = saved; else delete globalThis.document; });
  const style = new Map([['--unrelated', 'kept']]);
  const initial = { tagName: 'svg' };
  const mark = { childNodes: [initial], replaceChildren(...nodes) { this.childNodes = nodes; } };
  const name = { textContent: 'OpenRoom', classList: { contains: value => value === 'brand-name' } };
  globalThis.document = {
    title: 'OpenRoom — Home',
    documentElement: { style: {
      setProperty: (key, value) => style.set(key, value), removeProperty: key => style.delete(key),
    } },
    querySelectorAll: selector => selector === '.brand-mark' ? [mark] : [name],
    createElement: tagName => ({ tagName }),
  };
  const palette = { accent: '#2f6b3c', accentHover: '#295e35', accentInk: '#285b33', accentSoft: '#d1ded4', onAccent: '#fffaf0' };
  const base = { name: 'OpenRoom', accent: null, hasLogo: false, logoVersion: null, revision: 'initial' };
  const green = { ...base, name: 'Nhóm A', accent: palette, hasLogo: true, logoVersion: 'abc' };
  applyBranding(green);
  applyBranding(null);
  assert.equal(name.textContent, 'Nhóm A');
  assert.equal(mark.childNodes[0].src, '/api/branding/logo?v=abc');
  assert.equal(style.get('--accent'), palette.accent);
  applyBranding({ ...green, name: 'Nhóm B' });
  assert.equal(document.title, 'Nhóm B — Home');
  applyBranding(base);
  assert.equal(document.title, 'OpenRoom — Home');
  assert.equal(name.textContent, 'OpenRoom');
  assert.equal(mark.childNodes[0], initial);
  assert.deepEqual([...style], [['--unrelated', 'kept']]);
});
