import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Use the production field validators and scheduling helpers through Vite.
const root = fileURLToPath(new URL('..', import.meta.url));
async function load() {
  const [bundle] = await build({ root, configFile: false, envFile: false, logLevel: 'silent',
    build: { write: false, lib: { entry: 'src/host-model.ts', formats: ['es'] } } });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);
}
const model = await load();

test('activation consumes the entire fragment before navigation, including malformed links', () => {
  assert.equal(typeof model.takeActivation, 'function');
  const calls = [];
  const take = hash => model.takeActivation(hash, { replaceState: (...args) => calls.push(args) });
  assert.equal(take(''), undefined);
  assert.equal(take('#other'), undefined);
  assert.equal(calls.length, 0);
  const token = 'ab'.repeat(32);
  assert.ok(take('#activate=' + token) === token);
  for (const hash of ['#activate', '#activate=', '#activate=x', '#activate=' + token + '&next=/', '#activate=' + 'z'.repeat(64)]) {
    assert.ok(take(hash) === null);
  }
  assert.equal(calls.length, 6);
  for (const args of calls) assert.ok(JSON.stringify(args) === JSON.stringify([null, '', '/home']));
});

test('password submission validates before sending only the applicable credentials', () => {
  assert.equal(typeof model.passwordRequest, 'function');
  const current = '  ' + 'abcDEF'.repeat(3);
  const password = current + '  ';
  const token = 'ab'.repeat(32);
  const request = (changes, activation = undefined) => model.passwordRequest(activation, { current, password, repeat: password, ...changes });
  assert.ok(request({ password: 'a'.repeat(30) }).errors.password);
  assert.ok(request({ current: '' }).errors.current);
  assert.ok(request({ password: current }).errors.password);
  assert.ok(request({ repeat: password.trim() }).errors.repeat);
  assert.ok(!request({}, null).body);
  const set = request({ current: '' }, token);
  assert.equal(set.path, '/api/auth/activate');
  assert.deepEqual(Object.keys(set.body).sort(), ['password', 'token']);
  assert.ok(set.body.token === token && set.body.password === password);
  const change = request({});
  assert.equal(change.path, '/api/auth/change-password');
  assert.deepEqual(Object.keys(change.body).sort(), ['currentPassword', 'password']);
  assert.ok(change.body.currentPassword === current && change.body.password === password);
});

test('home handles activation before back navigation or sign-in; password dialog has local hints and no GET fallback', () => {
  const html = readFileSync(root + '/home.html', 'utf8');
  const home = readFileSync(root + '/src/home.ts', 'utf8');
  const init = home.slice(home.indexOf('async function init()'));
  assert.ok(init.indexOf('takeActivation(') >= 0 && init.indexOf('takeActivation(') < init.indexOf('initI18n()'));
  assert.ok(init.includes('if (activation !== undefined) return'));
  assert.ok(init.includes("addEventListener('hashchange'"));
  assert.ok(init.indexOf('if (activation !== undefined)') < init.indexOf('/api/auth/me'));
  const form = html.match(/<form id="host-password-form"[\s\S]*?<\/form>/)?.[0];
  assert.ok(form?.includes('method="post"') && form.includes('novalidate'));
  for (const key of ['current', 'password', 'repeat']) {
    const id = `host-${key}`;
    assert.ok(form.includes(`for="${id}"`));
    const match = form.match(new RegExp(`<input id="${id}"([^>]*)>\\s*<small id="${id}-hint"`));
    assert.ok(match?.[1].includes(`aria-describedby="${id}-hint"`) && match[1].includes('type="password"'));
    assert.ok(!match[1].includes(' name='));
    assert.ok(match[1].includes(`data-error="${id}-error"`) && form.includes(`id="${id}-error"`));
  }
});

const manager = { id: 'one', departmentId: 'work', role: 'manager' };
const host = { ...manager, role: 'host' };
const now = new Date(2031, 0, 2, 10).getTime();
const room = { roomId: 'room', name: 'Review', scheduledAt: now + 3600000, scheduleRevision: 4,
  ownerId: 'two', departmentId: 'work', mine: false, publicSchedule: false, peers: 0 };

test('department scope includes own rooms and ordinary colleagues’ rooms for managers only', () => {
  assert.equal(typeof model.roomScope, 'function');
  const own = { ...room, mine: true, ownerId: 'one', e2ee: 'protected' };
  assert.equal(model.roomScope(host, own), 'mine');
  assert.equal(model.roomScope(manager, own), 'mine');
  assert.equal(model.roomScope(manager, { ...own, mine: undefined }), 'mine');
  assert.equal(model.roomScope(manager, room), 'department');
  assert.equal(model.roomScope(host, room), undefined);
  assert.equal(model.roomScope(manager, { ...room, e2ee: 'protected' }), undefined);
  assert.equal(model.roomScope(manager, { ...room, departmentId: 'other' }), undefined);
  assert.equal(model.roomScope(manager, { ...room, departmentId: undefined }), undefined);
  assert.equal(model.roomScope(undefined, room), undefined);
});

test('private rescheduling uses local time and only the loaded revision and timing fields', () => {
  assert.equal(typeof model.rescheduleRequest, 'function');
  const draft = { date: '2031-01-03', time: '14:45', duration: '75', scheduleRevision: 0, publicSchedule: true };
  const request = (changes, input = {}) => model.rescheduleRequest(manager, { ...room, ...changes }, { ...draft, ...input }, now);
  assert.deepEqual(request({}).body, { scheduledAt: new Date(2031, 0, 3, 14, 45).getTime(), durationMinutes: 75, scheduleRevision: 4 });
  assert.equal(request({ scheduleRevision: 0 }).body.scheduleRevision, 0);
  for (const changes of [{ scheduleRevision: undefined }, { scheduleRevision: -1 }, { publicSchedule: true }, { peers: 1 },
    { clock: { since: now } }, { clock: { pause: {} } }, { scheduledAt: undefined }, { departmentId: 'other' }, { e2ee: 'protected' }]) {
    assert.ok(!request(changes).body);
  }
  assert.ok(!model.rescheduleRequest(undefined, room, draft, now).body);
  assert.ok(model.rescheduleRequest(host, { ...room, mine: true, ownerId: 'one' }, draft, now).body);
  assert.equal(request({}, { duration: '1e2' }).errors.duration, 'invalid-duration');
  assert.equal(request({}, { date: '2031-02-29' }).errors.date, 'invalid-schedule');
  assert.equal(request({}, { date: '2031-01-01' }).errors.date, 'past');
  assert.equal(request({ inviteExpiresAt: now + 7200000 }).errors.time, 'invalid-expiry');
});

test('management retains the original admin editor and separates private timing from metadata', () => {
  const html = readFileSync(root + '/home.html', 'utf8');
  const home = readFileSync(root + '/src/home.ts', 'utf8');
  assert.ok(html.includes('id="host-scopes"') && html.includes('data-scope="department"') && html.includes('data-scope="mine"'));
  assert.ok(home.includes('openSchedule(room)') && home.includes('data-reschedule='));
  const form = html.match(/<form id="host-time-form"[\s\S]*?<\/form>/)?.[0];
  assert.equal(form?.match(/<input /g)?.length, 3);
  for (const key of ['date', 'time', 'duration']) {
    const id = `host-${key}`;
    assert.ok(form.includes(`for="${id}"`));
    assert.ok(form.match(new RegExp(`<input id="${id}"[^>]*aria-describedby="${id}-hint"[^>]*>\\s*<small id="${id}-hint"`)));
    assert.ok(form.includes(`data-error="${id}-error"`) && form.includes(`id="${id}-error"`));
  }
});

test('search, guest join and access fields keep localized descriptions', () => {
  const html = readFileSync(root + '/home.html', 'utf8');
  for (const key of ['search', 'join-code', 'access-end', 'access-wait']) {
    const input = html.match(new RegExp(`<input [^>]*id="${key}"[^>]*>`))?.[0];
    assert.ok(input?.includes(`aria-describedby="${key}-hint"`), key);
    assert.ok(html.includes(`id="${key}-hint" data-host=`));
  }
});


test('activation fragments in the join field never become guest query strings', () => {
  assert.equal(typeof model.extractCode, 'function');
  const fragment = '#activate=' + 'ab'.repeat(32);
  for (const text of [fragment, '/home' + fragment, 'https://example.com/home' + fragment,
    '/home#ACTIVATE=bad', '?invite=ABC#activate', encodeURIComponent(fragment), 'ab'.repeat(32),
    '?invite=' + 'ab'.repeat(32), '?invite=%23activate%3Dx']) {
    assert.ok(!model.extractCode(text));
  }
  assert.ok(model.extractCode('https://example.com/?invite=abc') === 'ABC');
  assert.ok(model.extractCode('abc') === 'ABC');
});

test('home toolbar examples use input placeholders without a second row or loss of accessible names', () => {
  const html = readFileSync(root + '/home.html', 'utf8');
  for (const [id, hint, label] of [['search', 'searchHint', 'home.search.ph'], ['join-code', 'joinHint', 'home.join.ph']]) {
    const input = html.match(new RegExp(`<input id="${id}"[^>]*>`))[0];
    assert.ok(input.includes(`data-i18n-title="${label}"`));
    assert.ok(input.includes(`data-i18n-placeholder="${label}"`));
    assert.ok(html.includes(`<small id="${id}-hint" data-host="${hint}" hidden>`), `${id} example must not affect row height`);
  }
});
