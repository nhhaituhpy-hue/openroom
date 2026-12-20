import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Exercise the settings controller and same-origin API wrapper with no network or browser.
const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/drive-settings.ts', formats: ['es'] } },
});
globalThis.localStorage = { getItem: () => 'vi', removeItem() {} };
const { initDriveSettings } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);
const oauth = { driveMode: 'oauth', oauthReady: true, driveRevision: 'r+1&x', driveSource: 'portal' };
const root = { id: '1Ab-C_X', name: '<b>Lớp A</b>' };
function setup(t) {
  const elements = new Map();
  const element = () => ({
    value: '', dataset: {}, textContent: '', children: [], selectedOptions: [],
    append(node) { this.children.push(node); }, replaceChildren() { this.children = []; },
    getAttribute(key) { return this[key]; }, setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; }, after(node) { elements.set(node.id, node); },
    addEventListener(type, fn) { this['on' + type] = fn; }, focus() { this.focused = true; },
  });
  for (const [, tag, id] of html.matchAll(/(<[^>]*\bid="([^"]+)"[^>]*>)/g)) {
    elements.set(id, { ...element(), hidden: /\bhidden\b/.test(tag) });
  }
  const get = id => elements.get(id);
  globalThis.location = new URL('https://example.com/admin');
  globalThis.window = { addEventListener() {} };
  globalThis.document = { getElementById: get, createElement: element, addEventListener() {} };
  const sent = [], replies = [], updates = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    sent.push([url, opts.method, opts.body && JSON.parse(opts.body)]);
    return Response.json(await replies.shift());
  });
  const drive = initDriveSettings(state => updates.push(state));
  drive.load(oauth);
  return { get, drive, sent, replies, updates };
}

test('only connected OAuth exposes the root; rendering never contacts Drive or creates a folder', t => {
  const { get, drive, sent } = setup(t);
  assert.equal(get('drive-folder-form')?.hidden, false);
  const link = get('drive-folder-open');
  assert.ok(link.hidden && !link.href);
  assert.match(get('drive-folder-current').textContent, /OpenRoom/);
  assert.match(get('drive-folder-auto').textContent, /đầu tiên/);
  drive.load({ ...oauth, driveRoot: root });
  assert.equal(get('drive-folder-current').textContent, root.name);
  assert.equal(link.hidden, false);
  assert.equal(link.href, 'https://drive.google.com/drive/folders/1Ab-C_X');
  assert.match(html, /<a [^>]*id="drive-folder-open"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  for (const driveMode of ['locked', 'service-account', 'none']) {
    drive.load({ ...oauth, driveMode, driveRoot: root });
    assert.ok(get('drive-folder-form').hidden && !link.href);
    assert.equal(get('drive-folder-current').textContent, '');
  }
  assert.deepEqual(sent, []);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
test('creating the default root is explicit, serializes Drive writes, then refreshes the destination', async t => {
  const { get, sent, replies, updates } = setup(t);
  const next = { ok: true, ...oauth, driveRevision: 'r2', driveRoot: { ...root, name: 'OpenRoom' } };
  replies.push(next);
  const create = get('drive-folder-default');
  assert.equal(create?.hidden, false);
  create.onclick();
  assert.ok(get('drive-disconnect').disabled && create.disabled);
  create.onclick();
  await settle();
  assert.deepEqual(sent, [['/api/admin/drive/folder', 'PUT', { driveRevision: oauth.driveRevision, mode: 'default' }]]);
  assert.deepEqual(updates, [next]);
  assert.ok(create.hidden && !get('drive-folder-open').hidden && !get('drive-disconnect').disabled);
  assert.match(get('drive-folder-status').textContent, /Đã lưu/);
});

const submit = get => get('drive-folder-form').onsubmit({ preventDefault() {} });
function choose(get, value) {
  const select = get('drive-folder-choice');
  select.value = value;
  select.selectedOptions = get('drive-folder-list').children.filter(option => option.value === value);
  select.onchange();
}

test('Change pages through writable folders, distinguishes duplicate names and saves by ID with the current revision', async t => {
  const { get, sent, replies, updates, drive } = setup(t);
  drive.load({ ...oauth, driveRoot: root });
  const other = { id: '2_other', name: root.name };
  const next = { ...oauth, ok: true, driveRevision: 'r2', driveRoot: other };
  replies.push({ ok: true, folders: [root], nextPageToken: 'a&b=/+' }, { ok: true, folders: [other] }, next, { ok: true, folders: [] });
  assert.ok(get('drive-folder-change'));
  get('drive-folder-change').onclick();
  await settle();
  const path = '/api/admin/drive/folders?driveRevision=r%2B1%26x';
  assert.deepEqual(sent, [[path, 'GET', undefined]]);
  const more = get('drive-folder-more');
  assert.equal(more.hidden, false);
  more.onclick();
  await settle();
  assert.deepEqual(sent[1], [path + '&pageToken=a%26b%3D%2F%2B', 'GET', undefined]);
  const options = get('drive-folder-list').children;
  assert.equal(options.length, 2);
  assert.ok(options[0].textContent.includes(root.name));
  assert.notEqual(options[0].textContent, options[1].textContent);
  assert.ok(more.hidden);
  choose(get, options[1].value);
  assert.equal(get('drive-folder-choice-text').textContent, options[1].textContent);
  submit(get);
  await settle();
  assert.deepEqual(sent[2], ['/api/admin/drive/folder', 'PUT', { driveRevision: oauth.driveRevision, mode: 'existing', id: other.id }]);
  assert.deepEqual(updates, [next]);
  assert.ok(get('drive-folder-editor').hidden);
  get('drive-folder-change').onclick();
  await settle();
  assert.equal(sent[3][0], '/api/admin/drive/folders?driveRevision=r2');
  assert.match(get('drive-folder-list-status').textContent, /Không/);
});

test('manual entry sends only a valid ID, preserves failing input and never fetches the pasted link', async t => {
  const { get, sent, replies } = setup(t);
  replies.push({ ok: true, folders: [] });
  get('drive-folder-change').onclick();
  await settle();
  choose(get, 'manual');
  const field = get('drive-folder-id');
  assert.ok(field);
  for (const value of ['', 'a/b', 'root', 'x'.repeat(257), 'https://example.com/drive/folders/xyz',
    'https://drive.google.com/file/d/x', 'https://drive.google.com/drive/folders/abc/def']) {
    field.value = value;
    submit(get);
    assert.equal(field['aria-invalid'], 'true');
    assert.ok(field.focused);
    assert.equal(sent.length, 1);
  }
  for (const [value, error, hint] of [
    ['https://drive.google.com/drive/u/0/folders/1Ab-C_X?usp=sharing', 'folder-unavailable', /quyền ghi/],
    [' 1Ab-C_X ', 'invalid-folder-id', /ID/],
    ['https://drive.google.com/drive/folders/1Ab-C_X/', 'stale-drive', /tải lại/],
    ['1Ab-C_X', 'drive-unavailable', /Drive/], ['1Ab-C_X', 'unauthorized', /đăng nhập lại/],
  ]) {
    replies.push({ error });
    field.value = value;
    submit(get);
    await settle();
    assert.deepEqual(sent.at(-1), ['/api/admin/drive/folder', 'PUT', { driveRevision: oauth.driveRevision, mode: 'existing', id: root.id }]);
    assert.equal(field.value, value);
    assert.equal(get('drive-folder-editor').hidden, false);
    assert.match(get('drive-folder-status').textContent + get('drive-folder-id-error').textContent, hint);
  }
  assert.equal(sent.length, 6);
});

test('new root validates trimmed names, retains errors and submits only the active field', async t => {
  const { get, sent, replies, updates } = setup(t);
  replies.push({ error: 'drive-unavailable' }, { error: 'invalid-folder-name' }, { ok: true, ...oauth, driveRevision: 'r3', driveRoot: root });
  get('drive-folder-change').onclick();
  await settle();
  assert.match(get('drive-folder-list-status').textContent, /Drive/);
  choose(get, 'manual');
  get('drive-folder-id').value = 'unused';
  choose(get, 'create');
  const field = get('drive-folder-name');
  assert.ok(field);
  for (const value of [' ', ' . ', '..', 'x'.repeat(101), 'a/b', 'a\\b', 'a\tb', 'a\x7fb', 'a\u2028b']) {
    field.value = value;
    submit(get);
    assert.ok(field.focused && field['aria-invalid'] === 'true');
    assert.equal(sent.length, 1);
  }
  field.value = ` ${'A'.repeat(100)} `;
  submit(get);
  await settle();
  assert.deepEqual(sent[1][2], { mode: 'create', name: 'A'.repeat(100), driveRevision: oauth.driveRevision });
  assert.equal(field.value, ` ${'A'.repeat(100)} `);
  assert.match(get('drive-folder-name-error').textContent, /100/);
  field.value = ` ${root.name.replaceAll('/', '')} `;
  submit(get);
  await settle();
  assert.deepEqual(sent[2][2], { mode: 'create', name: '<b>Lớp A<b>', driveRevision: oauth.driveRevision });
  assert.equal(field.value, '');
  assert.equal(updates.length, 1);
});

test('cancel and logout discard delayed pages and folder saves', async t => {
  const { get, drive, sent, replies, updates } = setup(t);
  const page = Promise.withResolvers(), write = Promise.withResolvers();
  replies.push(page.promise, { ok: true, folders: [] }, write.promise);
  get('drive-folder-change').onclick();
  get('drive-folder-cancel').onclick();
  assert.ok(get('drive-folder-change').focused);
  get('drive-folder-change').onclick();
  page.resolve({ ok: true, folders: [root] });
  await settle();
  assert.equal(get('drive-folder-list').children.length, 0);
  choose(get, 'default');
  submit(get);
  submit(get);
  assert.deepEqual(sent.slice(2), [['/api/admin/drive/folder', 'PUT', { mode: 'default', driveRevision: oauth.driveRevision }]]);
  drive.clear();
  write.resolve({ ok: true, ...oauth, driveRoot: root });
  await settle();
  assert.deepEqual(updates, []);
  assert.ok(get('drive-folder-form').hidden);
  assert.equal(get('drive-folder-current').textContent, '');
});

test('the folder editor is independent and all static and dynamic copy is localized', () => {
  const form = html.split('id="drive-folder-form"')[1].split('</form>')[0];
  assert.doesNotMatch(form, /drive-client-|cfg-drive-folder|drive-service-account/);
  const sources = [form, readFileSync(new URL('../src/drive-folder.ts', import.meta.url), 'utf8')];
  const keys = new Set(sources.join(' ').match(/drive\.folder\.[\w.]+/g));
  for (const messages of readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8').split('  vi: {')) {
    for (const key of keys) assert.ok(messages.includes(`'${key}': '`), key);
    assert.match(messages, /'drive.folder.scope': .*drive\.file/);
  }
});

test('a malformed success cannot replace the last confirmed root or create an unsafe folder link', async t => {
  const { get, replies, updates } = setup(t);
  replies.push({ ...oauth, ok: true, driveRoot: { id: '..', name: 'Invalid' } });
  get('drive-folder-default').onclick();
  await settle();
  assert.deepEqual(updates, []);
  assert.ok(get('drive-folder-open').hidden);
  assert.match(get('drive-folder-status').textContent, /Drive/);
});
