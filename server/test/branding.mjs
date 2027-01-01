import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-'));
process.env.DATA_DIR = dir;
const { readBranding, saveBrandName, saveBrandLogo, removeBrandLogo, resetBranding, readLogo, imageType, MAX_LOGO_BYTES, DEFAULT_BRAND_NAME } =
  await import('../dist/branding.js');

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20, 2)]);

test('RP-56a the name and logo are validated, stored, served from their bytes and reset', () => {
  // defaults
  const initial = readBranding();
  assert.equal(initial.name, DEFAULT_BRAND_NAME);
  assert.equal(initial.logo, null);
  assert.equal(readLogo(), null);

  // the type is read from the bytes
  assert.equal(imageType(png), 'image/png');
  assert.equal(imageType(jpeg), 'image/jpeg');
  assert.equal(imageType(webp), 'image/webp');
  assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null, 'SVG is refused');
  assert.equal(imageType(Buffer.from('not an image')), null);
  assert.equal(imageType(Buffer.alloc(0)), null);

  // name: plain text, trimmed, bounded, no markup or control characters
  for (const bad of ['', ' ', 'a'.repeat(61), ' name', 'name ', 'A<b>', 'line\nbreak', 42, null]) {
    assert.throws(() => saveBrandName({ name: bad, revision: initial.revision }), { message: 'invalid' }, JSON.stringify(bad));
  }
  assert.throws(() => saveBrandName({ name: 'Trường', revision: initial.revision, extra: 1 }), { message: 'invalid' });
  assert.throws(() => saveBrandName({ name: 'Trường', revision: 'old' }), { message: 'stale' });
  const named = saveBrandName({ name: 'Trường THPT Hạnh Hiền', revision: initial.revision });
  assert.equal(named.name, 'Trường THPT Hạnh Hiền');
  assert.notEqual(named.revision, initial.revision);
  assert.equal(readBranding().name, 'Trường THPT Hạnh Hiền');

  // logo: bytes checked, size capped, stale revision refused
  assert.throws(() => saveBrandLogo(Buffer.from('GIF89a....'), named.revision), { message: 'invalid-image' });
  assert.throws(() => saveBrandLogo(Buffer.alloc(MAX_LOGO_BYTES + 1, 1), named.revision), { message: 'too-big' });
  assert.throws(() => saveBrandLogo(png, 'old'), { message: 'stale' });
  const withLogo = saveBrandLogo(png, named.revision);
  assert.equal(withLogo.logo.mime, 'image/png');
  assert.equal(withLogo.logo.bytes, png.length);
  assert.match(withLogo.logo.version, /^[0-9a-f]{12}$/);
  const served = readLogo();
  assert.ok(served.bytes.equals(png), 'the exact bytes are served back');
  assert.equal(served.mime, 'image/png');
  assert.equal(fs.existsSync(path.join(dir, 'branding', `logo-${withLogo.logo.version}.png`)), true);

  // replacing the logo removes the old file
  const jpg = saveBrandLogo(jpeg, withLogo.revision);
  assert.equal(jpg.logo.mime, 'image/jpeg');
  assert.equal(fs.existsSync(path.join(dir, 'branding', `logo-${withLogo.logo.version}.png`)), false, 'old file removed');
  assert.ok(readLogo().bytes.equals(jpeg));

  // removing the logo keeps the name
  const removed = removeBrandLogo();
  assert.equal(removed.logo, null);
  assert.equal(removed.name, 'Trường THPT Hạnh Hiền');
  assert.equal(readLogo(), null);

  // reset puts back the default name and removes any logo
  saveBrandLogo(png, removed.revision);
  const reset = resetBranding();
  assert.equal(reset.name, DEFAULT_BRAND_NAME);
  assert.equal(reset.logo, null);
  assert.equal(readLogo(), null);
  assert.equal(fs.readdirSync(path.join(dir, 'branding')).filter((f) => f.startsWith('logo-')).length, 0);

  // routes: reading is public, changing is admin-only, logo served with nosniff
  const http = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const pub = http.slice(http.indexOf("if (path === '/api/branding' && method === 'GET')"), http.indexOf("if (path === '/api/admin/branding'"));
  assert.ok(pub.includes("path === '/api/branding/logo' && method === 'GET'") && pub.includes("'x-content-type-options': 'nosniff'"));
  assert.ok(pub.includes('if-none-match'));
  const admin = http.slice(http.indexOf("if (path === '/api/admin/branding'"), http.indexOf("if (path === '/api/admin/branding'") + 2200);
  assert.ok(admin.includes("if (s?.role !== 'admin') return sendJson(res, 401"), 'admin only');
  assert.ok(admin.includes("if (path === '/api/admin/branding' && method === 'GET') return sendJson(res, 200, brandingReply())"), 'the admin form can read the current revision');
  assert.ok(admin.includes("readRaw(req, MAX_LOGO_BYTES)") && admin.includes("sendJson(res, 413, { error: 'too-big' })"));
  fs.rmSync(dir, { recursive: true, force: true });
});
