import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('RP-57 the installed app keeps only the shell: no invite URLs, no API or private data, and the offline page promises nothing', () => {
  const sw = read('../public/sw.js');
  // never intercepts API, signaling, MCP or any URL with a query string (invite / room links)
  assert.ok(sw.includes("if (url.search) return;"), 'query strings are left alone');
  assert.ok(sw.includes("url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/') || url.pathname === '/mcp'"));
  // navigations: network only, failure shows the offline page — never a cached page
  assert.ok(sw.includes("if (request.mode === 'navigate')"));
  assert.ok(sw.includes("fetch(request.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow' })"));
  assert.ok(sw.includes(".catch(() => caches.match('/offline.html'))"));
  // the precache list holds the offline page, manifest and icons only
  const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]*\]);/)[1].replace(/\'/g, '"'));
  assert.deepEqual(shell.sort(), ['/icon-192.png', '/icon-512.png', '/manifest.webmanifest', '/offline.html']);
  assert.ok(!shell.some((p) => p.startsWith('/api') || p.includes('?') || p === '/' || p === '/home'), 'no page or invite is precached');
  // what may be put in a cache at runtime: hashed assets, icons, manifest only
  assert.ok(sw.includes("const STATIC = /^\\/assets\\/[^/]+$|^\\/icon-\\d+\\.png$|^\\/manifest\\.webmanifest$/;"));
  assert.ok(sw.includes('caches.keys()') && sw.includes('caches.delete(key)'), 'old caches are removed on update');

  // offline page: says meetings need a connection, in both languages, and has no scripts
  const offline = read('../public/offline.html');
  assert.ok(offline.includes('OpenRoom cần kết nối') && offline.includes('meetings do not work offline'));
  assert.ok(!/<script/i.test(offline) && !offline.includes('http'), 'the offline page loads nothing');

  // manifest: starts at the home shell, standalone, real icons that exist
  const manifest = JSON.parse(read('../public/manifest.webmanifest'));
  assert.equal(manifest.start_url, '/home');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, '#2b45e3');
  assert.equal(manifest.background_color, '#f8f8f6');
  assert.ok(!JSON.stringify(manifest).includes('?'), 'no invite or room URL in the manifest');
  for (const icon of manifest.icons) {
    assert.ok(existsSync(new URL(`../public${icon.src}`, import.meta.url)), `${icon.src} exists`);
    const bytes = readFileSync(new URL(`../public${icon.src}`, import.meta.url));
    assert.ok(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${icon.src} is a PNG`);
    const [w, h] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    assert.equal(`${w}x${h}`, icon.sizes);
  }
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));

  for (const path of ['../index.html', '../home.html']) {
    assert.ok(read(path).includes(`name="theme-color" content="${manifest.theme_color}"`), path);
  }
  // only the home page links the manifest and registers the worker
  const home = read('../home.html');
  assert.ok(home.includes('<link rel="manifest" href="/manifest.webmanifest">') && home.includes('name="theme-color"'));
  const homeTs = read('../src/home.ts');
  assert.ok(homeTs.includes('registerPwa()'));
  // the landing page also links the manifest (the install prompt is offered there),
  // but it never registers the worker
  assert.ok(read('../index.html').includes('<link rel="manifest" href="/manifest.webmanifest">'));
  for (const page of ['../index.html', '../admin.html', '../src/main.ts', '../src/admin.ts']) {
    const text = read(page);
    assert.ok(!text.includes('registerPwa'), `${page} does not register the worker`);
  }
  assert.ok(!read('../admin.html').includes('manifest.webmanifest'), 'the admin page is not an install surface');
  const pwa = read('../src/pwa.ts');
  assert.ok(pwa.includes("navigator.serviceWorker.register('/sw.js', { scope: '/' })") && pwa.includes("location.protocol === 'https:'"));

  // nginx: worker and manifest revalidated, worker allowed at the root, manifest typed
  const nginx = read('../nginx.conf');
  assert.ok(nginx.includes('location = /sw.js') && nginx.includes('add_header Service-Worker-Allowed "/";') && nginx.includes('add_header Cache-Control "no-cache";'));
  assert.ok(nginx.includes('location = /manifest.webmanifest') && nginx.includes('default_type application/manifest+json;'));
  assert.ok(nginx.includes('location = /offline.html'));
});
