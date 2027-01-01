import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-colour-'));
process.env.DATA_DIR = dir;
const { deriveAccent, contrastRatio, hexToRgb, mixHex, PAPER, SURFACE, INK } = await import('../dist/brandingColor.js');
const { readBranding, saveBrandAccent, saveBrandName, resetBranding } = await import('../dist/branding.js');

test('RP-56b the accent palette keeps readable contrast, refuses colours that cannot, and resets', () => {
  // maths
  assert.deepEqual(hexToRgb('#b4500b'), [180, 80, 11]);
  assert.equal(hexToRgb('b4500b'), null);
  assert.equal(hexToRgb('#b45'), null);
  assert.equal(contrastRatio('#ffffff', '#000000').toFixed(1), '21.0');
  assert.equal(contrastRatio('#000000', '#000000'), 1);
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');

  // a palette is derived from one colour and every pair meets its rule
  for (const base of ['#b4500b', '#2f6b3c', '#1f5fbf', '#7a1fa2', '#8a1c1c', '#0f6b6b']) {
    const p = deriveAccent(base);
    assert.ok(p, `${base} accepted`);
    assert.equal(p.accent, base);
    assert.ok(contrastRatio(p.accent, PAPER) >= 3, `${base}: accent on paper >= 3:1`);
    assert.ok(contrastRatio(p.accentInk, SURFACE) >= 4.5, `${base}: ink on surface >= 4.5:1`);
    assert.ok(contrastRatio(p.accentInk, p.accentSoft) >= 4.5, `${base}: ink on soft tint >= 4.5:1`);
    assert.ok(contrastRatio(p.accent, p.onAccent) >= 4.5, `${base}: text on accent >= 4.5:1`);
    assert.ok(contrastRatio(p.accentHover, p.onAccent) >= 4.5, `${base}: hover keeps the text readable`);
    assert.notEqual(p.accentHover, p.accent, `${base}: hover is visibly darker`);
  }
  // colours that cannot be made to work are refused, never silently adjusted
  for (const bad of ['#ffff00', '#ffffff', '#f5f0e0', '#777777', 'red', '#12345', '', '#b4500b00']) {
    assert.equal(deriveAccent(bad), null, `${bad} refused`);
  }

  // storing: one colour, validated; default accent stays null
  const initial = readBranding();
  assert.equal(initial.accent, null);
  assert.throws(() => saveBrandAccent({ accent: '#ffff00', revision: initial.revision }), { message: 'contrast' });
  assert.throws(() => saveBrandAccent({ accent: 'blue', revision: initial.revision }), { message: 'contrast' });
  assert.throws(() => saveBrandAccent({ accent: '#2f6b3c', revision: 'old' }), { message: 'stale' });
  assert.throws(() => saveBrandAccent({ accent: '#2f6b3c', revision: initial.revision, extra: 1 }), { message: 'invalid' });
  const saved = saveBrandAccent({ accent: '#2f6b3c', revision: initial.revision });
  assert.equal(saved.accent.accent, '#2f6b3c');
  assert.equal(saved.accent.onAccent, '#fffaf0');
  assert.equal(readBranding().accent.accent, '#2f6b3c');
  assert.equal(readBranding().name, 'OpenRoom', 'the accent does not touch the name');

  // the name and the accent live side by side, each with its own revision
  const named = saveBrandName({ name: 'Trường THPT Hạnh Hiền', revision: saved.revision });
  assert.equal(named.accent.accent, '#2f6b3c');
  assert.equal(named.name, 'Trường THPT Hạnh Hiền');

  // null clears the accent only
  const cleared = saveBrandAccent({ accent: null, revision: named.revision });
  assert.equal(cleared.accent, null);
  assert.equal(cleared.name, 'Trường THPT Hạnh Hiền');

  // reset clears everything
  saveBrandAccent({ accent: '#1f5fbf', revision: cleared.revision });
  const reset = resetBranding();
  assert.equal(reset.accent, null);
  assert.equal(reset.name, 'OpenRoom');

  // the public reply carries the palette; the route passes accent through and maps contrast to 400
  const http = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  assert.ok(http.includes("logoVersion: branding.logo?.version ?? null, accent: branding.accent"));
  assert.ok(http.includes("'accent' in input") && http.includes('saveBrandAccent(input)'));
  assert.ok(http.includes("['stale', 'too-big', 'invalid-image', 'contrast']"));
  fs.rmSync(dir, { recursive: true, force: true });
});
