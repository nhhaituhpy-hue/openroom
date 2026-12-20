import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const html = read('../index.html');
test('optional note has a persistent, localized example in the pause dialog', () => {
  const form = html.split('id="break-dialog"')[1].split('</dialog>')[0];
  assert.match(form, /<input [^>]*id="break-reason"[^>]*aria-describedby="break-reason-example"[^>]*>\s*<[^>]+id="break-reason-example"[^>]*data-i18n="break.reasonExample"/);
  const [en, vi] = read('../src/i18n.ts').split('  vi: {');
  assert.match(en, /'break.reasonExample': .Example: .*240/);
  assert.match(vi, /'break.reasonExample': .Ví dụ: Tạm nghỉ để chuẩn bị tài liệu\. .*240/);
});

// Exercise the real controller and translations without requiring a browser.
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/intermission.ts', formats: ['es'] } },
});
globalThis.localStorage = { getItem: () => 'vi' };
const { Intermission } = await import(`data:text/javascript;base64,${Buffer.from(bundle.output[0].code).toString('base64')}`);
const clock = { now: Date.now(), since: null, elapsed: 100, round: 1, pause: null };
const reason = '<b>Tạm nghỉ để chuẩn bị tài liệu.</b>';
function setup() {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(k,v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
      showModal() { this.open = true; }, close() { this.open = false; }, focus() { this.focused = true; },
    });
    return elements.get(id);
  };
  globalThis.document = { hidden: true, getElementById: get, querySelectorAll: () => [],
    querySelector: () => null, addEventListener() {} };
  const sent = [];
  const rest = new Intermission(async (...args) => { sent.push(args); return { clock }; });
  return { get, sent, rest };
}

test('pause checks the field, keeps invalid input, then sends trimmed text only with pause', () => {
  const { get, sent, rest } = setup();
  rest.update(clock, true);
  get('break-open').onclick();
  const input = get('break-reason');
  input.value = 'x'.repeat(241);
  get('break-confirm').onclick();
  assert.equal(sent.length, 0);
  assert.equal(input.value.length, 241);
  assert.ok(input.focused && input['aria-invalid'] === 'true');
  assert.match(get('break-reason-error').textContent, /240/);
  input.value = `  ${reason}  `;
  input.oninput();
  get('break-confirm').onclick();
  assert.equal(sent[0][0], 'pause');
  assert.ok(sent[0][1] > clock.now);
  assert.equal(sent[0][2], reason);
  rest.update({ ...clock, pause: { at: clock.now, until: null, reason } }, true);
  assert.equal(input.value, '');
  get('break-resume').onclick();
  assert.equal(sent[1][0], 'resume');
  assert.equal(sent[1][2], undefined);
});

test('members see literal text only while admitted and paused, including after reconnect', () => {
  const { get, rest } = setup();
  const paused = { ...clock, pause: { at: clock.now, until: null, reason } };
  const message = get('break-message');
  for (const host of [false, true]) {
    rest.update(paused, host);
    assert.equal(message.textContent, reason);
    assert.equal(message.hidden, false);
    rest.offline();
    assert.equal(message.textContent, '');
    rest.update(paused, host);
    assert.equal(message.textContent, reason);
    for (const next of [clock, { ...clock, pause: { at: clock.now, until: null } }, undefined]) {
      rest.update(paused, host);
      rest.update(next, host);
      assert.equal(message.textContent, '');
      assert.ok(message.hidden);
    }
  }
});

test('going offline clears drafts without rewinding the last displayed running time', () => {
  const { get, rest, sent } = setup();
  rest.update({ ...clock, since: clock.now }, true);
  get('elapsed').textContent = '00:01:20';
  get('break-open').onclick();
  get('break-reason').value = reason;
  rest.offline();
  assert.equal(get('elapsed').textContent, '00:01:20');
  assert.equal(get('break-reason').value, '');
  assert.equal(get('break-dialog').open, false);
  get('break-open').onclick();
  get('break-confirm').onclick();
  assert.equal(sent.length, 0);
});
