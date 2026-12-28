import test from 'node:test';
import assert from 'node:assert/strict';

import * as model from '../src/recording-library-model.ts';
const row = (id, extra = {}) => ({
  id, fileName: `${id}.webm`, roomName: 'Lớp A', uploadedAt: 100, size: 50,
  local: true, sync: 'server', retryable: false, ...extra,
});

test('sessions are independent of room names; numeric parts beat late uploads, legacy files never coalesce', () => {
  const input = [row('late', { sessionId: 'one', part: 10, uploadedAt: 2 }),
    row('one'), row('other', { sessionId: 'two', startedAt: 300 }), row('legacy'),
    row('first', { sessionId: 'one', roomName: 'Old name', part: 2, startedAt: 200 })];
  const groups = model.groupRecordings(input);
  assert.deepEqual(groups.map(g => g.parts.map(p => p.id)), [['other'], ['first','late'], ['one'], ['legacy']]);
  assert.equal(input[0].id, 'late');
});

test('filter by local date, status and text without splitting a run; clamp pages and retain whole-library storage totals', () => {
  const date = new Date(2026, 10, 15, 23, 55).getTime();
  const rows = [row('clip', { sessionId: 'a', sync: 'failed', startedAt: date }),
    row('second', { sessionId: 'a', startedAt: date + 600000, local: false, driveId: 'File_2', sync: 'verified' }),
    row('gone', { local: false }), ...Array.from({ length: 10 }, (_, i) => row(String(i)))];
  const all = model.groupRecordings(rows);
  assert.deepEqual(model.storage(rows), { server: 550, saved: 50 });
  const result = model.libraryPage(all, { search: ' CLIP ', day: '2026-11-15', status: 'failed' }, 3);
  assert.equal(result.page, 1);
  assert.deepEqual(result.groups[0].parts.map(r => r.id), ['clip', 'second']);
  assert.equal(model.libraryPage(all, { search: 'lớp', day: '2026-11-16' }, 1).count, 1);
  assert.equal(model.libraryPage(all, { status: 'pending' }, 1).count, 0);
  assert.equal(model.libraryPage(all, {}, 1).groups.length, 10);
  assert.equal(model.libraryPage(all, {}, 4).groups.length, 2);
});

test('never infer deletion eligibility from a missing flag or invalid Drive ID; distinguish all three delete scopes', async () => {
  const drive = row('a', { driveId: 'Ab_c-3', sync: 'unverified' });
  const remote = { ...drive, local: false };
  const failed = row('b', { sync: 'failed', retryable: true });
  for (const id of ['root', '../file', '', 'bad?x', 'https://example.com', 'a'.repeat(257)]) {
    assert.equal(model.validDriveId(id), false);
  }
  assert.equal(model.removal({ ...drive, driveId: '../bad' }), undefined);
  for (const sync of ['pending','verified','unverified',undefined]) assert.equal(model.removal(row('x', {sync})), undefined);
  assert.equal(model.removal(row('x', { local: undefined })), undefined);
  assert.equal(model.removal(drive), 'local');
  assert.equal(model.removal(remote), 'entry');
  const calls = [];
  const api = async (path, options) => { calls.push([path, options.method]); return { ok: true }; };
  for (const [record, action] of [[drive,'local'],[remote,'entry'],[failed,'retry'],[failed,'permanent']]) {
    await model.changeRecording(record, action, api);
  }
  for (const action of ['local','permanent','retry']) await assert.rejects(model.changeRecording(remote, action, api));
  await assert.rejects(model.changeRecording(row('..'), 'permanent', api));
  assert.deepEqual(calls, [['/api/recordings/a/local','DELETE'],['/api/recordings/a/entry','DELETE'],
    ['/api/recordings/b/retry','POST'],['/api/recordings/b','DELETE']]);
  for (const reply of [null, {}, {ok: 1}, {ok:false}]) {
    await assert.rejects(model.changeRecording(failed, 'retry', async () => reply));
  }
});

test('read bytes only through same-origin admin endpoints and reject unavailable sources, errors and incomplete data', async t => {
  let result;
  const fetch = t.mock.method(globalThis, 'fetch', async () => result);
  const clip = row('part #2', { size: 4, driveId: 'privateFile' });
  const signal = new AbortController().signal;
  for (const fromDrive of [true, false]) {
    result = new Response('data', { headers: { 'content-type': 'video/webm' } });
    const blob = await model.readPart(clip, fromDrive, signal);
    assert.equal(await blob.text(), 'data');
    const [path, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(path, '/api/recordings/part%20%232' + (fromDrive ? '/drive' : ''));
    assert.equal(init.signal, signal);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
  }
  await assert.rejects(model.readPart({ ...clip, local:false }, false, signal));
  await assert.rejects(model.readPart(row('part'), true, signal));
  assert.equal(fetch.mock.calls.length, 2);
  for (result of [new Response('data', {status:403}), new Response('x'), new Response('null',{headers:{'content-type':'application/json'}})]) {
    await assert.rejects(model.readPart(clip, true, signal));
  }
});

function playerFixture(t) {
  const video = {
    src: '', onended: null, onerror: null, onplaying: null,
    removeAttribute() { this.src = ''; }, pause() {}, load() {}, async play() { this.onplaying?.(); },
  };
  const reads = [], states = [], revoked = [];
  t.mock.method(URL, 'createObjectURL', () => `blob:${reads.length}`);
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  const read = (r, drive, signal) => new Promise((resolve, reject) => reads.push({ id:r.id, drive, signal, resolve, reject }));
  const group = model.groupRecordings([row('a', { sessionId:'run', part:1 }),
    row('b', { sessionId:'run', part:2, local:false, driveId:'file' }), row('c', { sessionId:'run', part:3 })])[0];
  return { video, group, reads, states, revoked, player: model.createPlayer(video, state => states.push(state), read) };
}

test('play requests one part at a time, stops on failure and only advances again on explicit retry or navigation', async t => {
  const { video, group, player, reads, states, revoked } = playerFixture(t);
  const loaded = player.play(group, 0);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].drive, false);
  reads[0].resolve(new Blob(['a']));
  await loaded;
  const next = video.onended();
  assert.equal(reads[1].drive, true);
  assert.deepEqual(revoked, ['blob:1']);
  reads[1].reject(new Error());
  await next;
  assert.equal(states.at(-1).phase, 'failed');
  assert.equal(states.at(-1).index, 1);
  assert.equal(reads.length, 2);
  assert.equal(video.src, '');
  const retry = player.move(0);
  assert.equal(reads[2].id, 'b');
  reads[2].resolve(new Blob(['b']));
  await retry;
  video.onerror();
  assert.equal(states.at(-1).phase, 'failed');
  assert.deepEqual(revoked, ['blob:1','blob:3']);
  assert.equal(reads.length, 3);
});

test('a late blob, stale ended callback and stale play rejection cannot replace a newer source; refresh removes revoked playback', async t => {
  const { video, group, player, reads, states, revoked } = playerFixture(t);
  const slow = player.play(group, 0);
  const second = player.move(1);
  assert.ok(reads[0].signal.aborted);
  let rejectPlay;
  video.play = () => new Promise((_,reject) => { rejectPlay = reject; });
  reads[1].resolve(new Blob(['b']));
  await Promise.resolve();
  const stale = video.onended;
  video.play = async () => video.onplaying();
  const third = player.move(1);
  reads[2].resolve(new Blob(['c']));
  reads[0].resolve(new Blob(['a']));
  rejectPlay(new Error());
  await Promise.all([slow,second,third]);
  stale();
  assert.equal(reads.length, 3);
  assert.equal(states.at(-1).phase, 'ready');
  assert.equal(player.refresh([group]), true);
  assert.equal(video.src, 'blob:3');
  assert.equal(player.refresh([{...group, parts:group.parts.slice(0,2)}]), false);
  assert.equal(video.src, '');
  assert.equal(states.at(-1), undefined);
  player.stop();
  assert.deepEqual(revoked, ['blob:2','blob:3']);
});

test('newly missing parts do not cause a silent jump on ended', async t => {
  const { video, group, player, reads, states } = playerFixture(t);
  const start = player.play(group, 0);
  reads[0].resolve(new Blob(['a']));
  await start;
  player.refresh([{ ...group, parts: [group.parts[0],group.parts[2]] }]);
  video.onended();
  assert.equal(states.at(-1).phase, 'gap');
  assert.equal(reads.length, 1);
  player.stop();
});

test('admin-only controls have paired localized examples, a persistent video, and a native cancel-first dialog', async () => {
  const { readFileSync } = await import('node:fs');
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const admin = read('admin.html');
  assert.ok(admin.includes('id="library-video"'));
  assert.match(admin, /<video id="library-video"[^>]*controls[^>]*playsinline/);
  assert.match(admin, /<dialog id="library-dialog"[^>]+>[\s\S]*?<button id="library-cancel"[^>]*autofocus[^>]*>[\s\S]*?<button id="library-confirm"/);
  const ui = read('src/recording-library.ts');
  for (const field of ['search', 'date', 'status']) {
    const id = `library-${field}`;
    assert.ok(ui.includes(`for="${id}"`));
    assert.ok(ui.includes(`aria-describedby="${id}-example"`));
    assert.match(ui, new RegExp(`(?:>|</select>)\\s*<small id="${id}-example"`));
  }
  const copy = read('src/recording-library-copy.ts');
  for (const lang of ['Example:', 'Ví dụ:']) assert.ok(copy.split(lang).length >= 4);
  assert.ok(!read('src/main.ts').includes('recording-library'));
  assert.ok(read('src/admin.ts').includes('recording-library'));
  assert.ok(read('src/admin.ts').includes('#download-audit'));
});

test('real admin API sends the required marker and same-origin credentials for mutations', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = { removeItem() {} };
  t.after(() => { globalThis.localStorage = previous; });
  const { api } = await import('../src/api.ts');
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ok:true}));
  await model.changeRecording(row('server'), 'permanent', api);
  await model.changeRecording(row('retry', {retryable:true}), 'retry', api);
  assert.equal(fetch.mock.calls.length, 2);
  for (const { arguments: [,init] } of fetch.mock.calls) {
    assert.equal(init.headers['X-OpenRoom'], '1');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
  }
});

test('autoplay refusal leaves the current blob available to native controls; stop cancels any subsequent read', async t => {
  const { video, group, player, reads, states, revoked } = playerFixture(t);
  video.play = async () => { throw new DOMException('blocked','NotAllowedError'); };
  const play = player.play(group, 0);
  reads[0].resolve(new Blob(['a']));
  await play;
  assert.equal(states.at(-1).phase, 'manual');
  assert.equal(video.src, 'blob:1');
  video.onplaying();
  const next = video.onended();
  player.stop();
  reads[1].resolve(new Blob(['b']));
  await next;
  assert.ok(reads[1].signal.aborted);
  assert.deepEqual(revoked, ['blob:1']);
  assert.equal(video.src, '');
  assert.equal(states.at(-1), undefined);
});

test('library refresh rejects ambiguous records without dropping legacy support', () => {
  const legacy = row('legacy');
  delete legacy.sync;
  delete legacy.local;
  delete legacy.retryable;
  assert.equal(model.validLibrary([legacy]), true);
  assert.equal(model.validLibrary([row('x'), row('x')]), false);
  for (const bad of [null, {id:'..'}, {local:'yes'}, {sync:'unexpected'}, {size:-1}, {part:1.5}, {sessionId:1}]) {
    assert.equal(model.validLibrary([bad && row('x',bad)]), false);
  }
});

test('media authorization loss is distinguishable from a broken part, so a concurrent download can revoke playback', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status:401}));
  await assert.rejects(model.readPart(row('x'), false, new AbortController().signal), {name:'NotAllowedError'});
});

// Run the real controller and API wrapper against a held media response.
async function libraryFixture(t, locale = 'en') {
  const { build } = await import('vite');
  const { fileURLToPath } = await import('node:url');
  const [bundle] = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/recording-library.ts', formats: ['es'] } },
  });
  const code = bundle.output.find(entry => entry.type === 'chunk').code;
  const buttons = [], saved = [], elements = new Map();
  const element = tag => {
    const item = {
      dataset: {}, value: '', open: false, classList: { contains: () => false },
      append() {}, replaceChildren() {}, insertAdjacentHTML() {}, focus() {}, scrollIntoView() {},
      showModal() { this.open = true; }, close() { this.open = false; },
      querySelectorAll: selector => selector === '[data-action]' ? buttons : [],
      click() { saved.push(this.download); },
    };
    if (tag === 'button') buttons.push(item);
    return item;
  };
  const get = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const globals = {
    localStorage: { getItem: () => locale, removeItem() {} },
    window: { addEventListener() {}, clearTimeout() {}, setTimeout(fn) { fn(); } },
    document: { createElement: element, getElementById: get },
    MutationObserver: class { observe() {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
  }
  const { initRecordingLibrary } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${locale}`);
  const library = initRecordingLibrary(String, String, () => {}, async () => {});
  const rows = [row('server'), row('both', { driveId: 'verified' }), row('remote', { local: false, driveId: 'other' }),
    row('failed', { sync: 'failed', retryable: true })];
  library.render(rows);
  const action = key => buttons.find(b => b.dataset.action === key);
  const held = Promise.withResolvers();
  const replies = [];
  const fetch = t.mock.method(globalThis, 'fetch', () => replies.shift() ?? held.promise);
  return { get, action, held, fetch, saved, replies };
}

for (const [locale, loss, advice, kept] of [
  ['en', /permanently delete.*saved AI summary.*entire recording session/i, /copy or download.*before confirming/i, /keeps?.*summary/i],
  ['vi', /xóa vĩnh viễn.*bản tóm tắt AI.*toàn bộ phiên ghi/i, /sao chép hoặc tải.*trước khi xác nhận/i, /giữ.*bản tóm tắt/i],
]) {
  test(`removing any part warns about losing session notes, unlike releasing a verified server copy (${locale})`, async t => {
    const { get, action, fetch } = await libraryFixture(t, locale);
    for (const scope of ['entry', 'permanent', 'local']) {
      action(scope).onclick();
      assert.equal(get('library-dialog').open, true);
      const warning = get('library-warning').textContent;
      if (scope === 'local') {
        assert.match(warning, kept);
        assert.doesNotMatch(warning, loss);
      } else {
        assert.match(warning, loss);
        assert.match(warning, advice);
      }
      get('library-cancel').onclick();
    }
    assert.equal(fetch.mock.callCount(), 0);
  });
}

test('a pending download locks every removal, including other rows and direct handlers, until the file is saved', async t => {
  const { get, action, held, fetch, saved } = await libraryFixture(t);
  const removals = ['permanent', 'local', 'entry'].map(action);
  assert.ok(removals.every(b => !b.disabled));
  action('download').onclick();
  const signal = fetch.mock.calls[0].arguments[1].signal;
  for (const button of removals) {
    assert.equal(button.disabled, true, button.dataset.action);
    button.onclick();
    assert.equal(get('library-dialog').open, false);
  }
  assert.equal(get('library-confirm').disabled, true);
  assert.equal(fetch.mock.calls.length, 1);
  assert.equal(signal.aborted, false);
  held.resolve(new Response(new Uint8Array(50)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, ['server.webm']);
  assert.ok(removals.every(b => !b.disabled));
  removals[0].onclick();
  assert.equal(get('library-dialog').open, true);
});

test('an unrelated retry with a failed refresh must not cancel a Drive download, but loss of access must', async t => {
  const { get, action, held, fetch, replies, saved } = await libraryFixture(t);
  action('driveDownload').onclick();
  const signal = fetch.mock.calls[0].arguments[1].signal;
  replies.push(Response.json({ ok: true }), Response.json({ error: 'busy' }, { status: 503 }));
  action('retry').onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(fetch.mock.calls.map(c => c.arguments[0]),
    ['/api/recordings/both/drive', '/api/recordings/failed/retry', '/api/recordings']);
  assert.equal(signal.aborted, false);
  assert.equal(action('entry').disabled, true);
  replies.push(Response.json({ error: 'unauthorized' }, { status: 401 }));
  get('library-refresh').onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(signal.aborted, true);
  held.resolve(new Response(new Uint8Array(50)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, []);
});

test('access revoked on a retry aborts a held download', async t => {
  const { action, held, fetch, replies, saved } = await libraryFixture(t);
  action('download').onclick();
  const signal = fetch.mock.calls[0].arguments[1].signal;
  replies.push(Response.json({ error: 'unauthorized' }, { status: 401 }));
  action('retry').onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(signal.aborted, true);
  held.resolve(new Response(new Uint8Array(50)));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, []);
});

test('opening playback uses the current sticky bar height, including a wrapped mobile toolbar', async t => {
  const { get, action } = await libraryFixture(t);
  const bar = { offsetHeight: 107 };
  get('dash-view').querySelector = selector => selector === '.home-topbar' ? bar : null;
  const panel = get('library-player');
  const offsets = new Map();
  panel.style = { setProperty: (name, value) => offsets.set(name, value) };
  const alignments = [];
  panel.scrollIntoView = options => alignments.push(options.block);
  for (const height of [107, 65]) {
    bar.offsetHeight = height;
    action('play').onclick();
    assert.equal(offsets.get('--library-bar'), `${height}px`);
  }
  assert.deepEqual(alignments, ['start', 'start']);
});

test('the wrapping status text follows filtering and clearing, including the default option', async t => {
  const { get } = await libraryFixture(t);
  const status = get('library-status');
  const label = get('library-status-text');
  assert.equal(label.textContent, 'All statuses');
  status.value = 'unverified';
  get('library-filters').oninput();
  assert.equal(label.textContent, 'Drive not verified');
  get('library-reset').onclick();
  assert.equal(label.textContent, 'All statuses');
});

test('RP-12 a gap between numbered parts of one session is reported, the last part is not guessed', async () => {
  const { readFileSync } = await import('node:fs');
  const { missingParts } = await import('../src/recording-library-model.ts');
  const row = (part, sessionId = 's1') => ({ id: 'id' + part, roomName: 'R', fileName: 'f' + part + '.webm', size: 1, uploadedAt: 1, startedAt: part, part, sessionId });
  assert.deepEqual(missingParts([row(1), row(3)]), [2], 'part 2 missing');
  assert.deepEqual(missingParts([row(1), row(2), row(3)]), [], 'nothing missing once part 2 arrives');
  assert.deepEqual(missingParts([row(1)]), [], 'a single part is not a gap');
  assert.deepEqual(missingParts([row(2), row(4)]), [3], 'leading and trailing parts are never guessed');
  assert.deepEqual(missingParts([{ ...row(1), part: undefined }, row(3)]), [], 'rows without part numbers are not compared');
  assert.deepEqual(missingParts([row(1), row(3), row(5)]), [2, 4]);
  const src = readFileSync(new URL('../src/recording-library.ts', import.meta.url), 'utf8');
  assert.match(src, /missingParts\(parts\)/);
  assert.ok(src.includes("t('lib.missing', { n: missing.join(', ')"));
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.equal(i18n.split("'lib.missing'").length - 1, 2);
});
