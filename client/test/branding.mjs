import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logoUrl, readBranding, withBrand } from '../src/branding-model.ts';

test('RP-56a branding is applied as text and image only, and broken branding is refused', () => {
  const view = readBranding({ name: 'Trường THPT Hạnh Hiền', hasLogo: true, logoVersion: 'abc123', revision: 'r1' });
  assert.equal(view.name, 'Trường THPT Hạnh Hiền');
  assert.equal(logoUrl(view.logoVersion), '/api/branding/logo?v=abc123');
  assert.equal(logoUrl(null), null);
  assert.equal(withBrand('OpenRoom — phòng học', 'Trường THPT Hạnh Hiền'), 'Trường THPT Hạnh Hiền — phòng học');
  assert.equal(withBrand('OpenRoom', 'OpenRoom'), 'OpenRoom');
  const palette = { accent: '#2f6b3c', accentHover: '#295e35', accentInk: '#285b33', accentSoft: '#d1ded4', onAccent: '#fffaf0' };
  const tinted = readBranding({ name: 'A', hasLogo: false, accent: palette, revision: 'r1' });
  assert.equal(tinted.accent.accent, '#2f6b3c');
  assert.equal(readBranding({ name: 'A', hasLogo: false, accent: { accent: 'red' }, revision: 'r1' }).accent, null, 'a malformed palette is ignored, not applied');
  assert.equal(readBranding({ name: 'A', hasLogo: false, revision: 'r1' }).accent, null);
  for (const bad of [null, {}, { name: '', hasLogo: false }, { name: 'x'.repeat(61), hasLogo: false }, { name: 'A', hasLogo: 'yes' }]) {
    assert.equal(readBranding(bad), null);
  }
  const module = readFileSync(new URL('../src/branding.ts', import.meta.url), 'utf8');
  assert.ok(module.includes('textContent') && !module.includes('innerHTML'), 'the name is written as text, never as markup');
  assert.ok(module.includes('createElement(\'img\')') && module.includes('image.alt = \'\''));
  assert.ok(module.includes('aria-label'));
  assert.ok(module.includes("root.setProperty('--accent', view.accent.accent)") && module.includes("root.setProperty('--on-accent', view.accent.onAccent)"), 'the accent palette is applied as CSS variables');
  for (const id of ['brand-accent', 'brand-save-accent', 'brand-reset-accent']) assert.ok(readFileSync(new URL('../admin.html', import.meta.url), 'utf8').includes(`id="${id}"`), id);
  for (const page of ['../src/main.ts', '../src/home.ts', '../src/admin.ts']) {
    assert.ok(readFileSync(new URL(page, import.meta.url), 'utf8').includes('showBranding()'), `${page} applies branding`);
  }
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['brand-name', 'brand-logo-file', 'brand-save', 'brand-logo-upload', 'brand-logo-remove', 'brand-reset', 'brand-logo-preview']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  const admin = readFileSync(new URL('../src/branding-admin.ts', import.meta.url), 'utf8');
  assert.ok(admin.includes("JSON.stringify({ name: value || 'OpenRoom', revision: current.revision })"));
  assert.ok(admin.includes("JSON.stringify({ reset: true, revision: current.revision })"));
  assert.ok(admin.includes("['image/png', 'image/jpeg', 'image/webp']") && admin.includes('256 * 1024'));
});
