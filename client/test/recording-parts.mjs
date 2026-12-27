import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RecordingParts, PART_STATE_KEY } from '../src/recording-parts.ts';

test('RP-09 a part is only confirmed by the server answering with the same size', () => {
  const parts = new RecordingParts();
  parts.start(1, 'recording-1-0001.webm', 1000);
  assert.deepEqual(parts.list(), [{ part: 1, name: 'recording-1-0001.webm', size: 1000, state: 'sending', local: false }]);
  const row = parts.confirm(1, 1000);
  assert.equal(row.state, 'confirmed');
  assert.equal(row.local, false);

  parts.start(2, 'recording-1-0002.webm', 2000);
  const short = parts.confirm(2, 1999);
  assert.equal(short.state, 'unclear', 'a different size is not a confirmation');
  assert.equal(short.local, true, 'the tab keeps the local copy');
  assert.deepEqual(parts.summary(), { total: 2, confirmed: 1, unclear: 1, rejected: 0 });
});

test('RP-09 a missing answer stays unclear and is never reported as saved or lost', () => {
  const parts = new RecordingParts();
  parts.start(1, 'a.webm', 10);
  const row = parts.unclear(1);
  assert.equal(row.state, 'unclear');
  assert.equal(row.local, true);
  assert.equal(parts.summary().confirmed, 0);
  // A late answer cannot turn an unclear part into a confirmation.
  parts.confirm(1, 10);
  assert.equal(parts.list()[0].state, 'unclear');
});

test('RP-09 a refused part is rejected, and a rejection is not overwritten by the error path', () => {
  const parts = new RecordingParts();
  parts.start(1, 'a.webm', 10);
  assert.equal(parts.reject(1).state, 'rejected');
  parts.unclear(1);
  assert.equal(parts.list()[0].state, 'rejected');
  assert.equal(parts.list()[0].local, true);
  assert.deepEqual(parts.summary(), { total: 1, confirmed: 0, unclear: 0, rejected: 1 });
});

test('RP-09 parts are listed in order, unknown parts are ignored and reset clears the run', () => {
  const parts = new RecordingParts();
  parts.start(3, 'c.webm', 30);
  parts.start(1, 'a.webm', 10);
  parts.start(2, 'b.webm', 20);
  assert.deepEqual(parts.list().map((r) => r.part), [1, 2, 3]);
  assert.equal(parts.confirm(9, 10), undefined);
  assert.equal(parts.unclear(9), undefined);
  parts.reset();
  assert.deepEqual(parts.list(), []);
  assert.deepEqual(parts.summary(), { total: 0, confirmed: 0, unclear: 0, rejected: 0 });
});

test('RP-09 the panel is wired to the part states and never calls an unconfirmed part saved', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const part = main.slice(main.indexOf('private beginPart()'), main.indexOf('private offerFile('));
  assert.match(part, /this\.recParts\.start\(part, ?name, ?size\)/);
  assert.match(part, /this\.recParts\.confirm\(part, ?result\.size\)/);
  assert.match(part, /this\.recParts\.reject\(part\)/);
  assert.match(part, /this\.recParts\.unclear\(part\)/);
  assert.ok(part.indexOf('this.recParts.confirm(') < part.indexOf('this.recParts.unclear(part)'));
  assert.match(main, /private renderPartStatus\(\): void/);
  assert.match(main, /this\.recParts\.reset\(\)/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('id="rec-parts" class="rec-parts hidden"'), 'the panel carries its own class and starts hidden');
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of Object.values(PART_STATE_KEY)) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} has an English and a Vietnamese string`);
  }
  assert.equal(i18n.split("'rec.parts.note'").length - 1, 2);
});

test('RP-11 a part can be sent again only while its copy is kept and it is not confirmed', () => {
  const parts = new RecordingParts();
  const upload = { url: '/api/recordings?room=R&filename=a.webm&day=2026-01-01', meta: '{"part":1}' };
  const blob = new Blob(['x']);
  parts.start(1, 'a.webm', 1);
  assert.equal(parts.retry(1), false, 'nothing to resend before a copy is kept');
  parts.unclear(1);
  assert.equal(parts.retry(1), false, 'no kept copy, no resend');
  parts.keep(1, blob, upload);
  assert.equal(parts.kept(1).blob, blob);
  assert.equal(parts.retry(1), true);
  assert.equal(parts.list()[0].state, 'sending');
  parts.confirm(1, 1);
  assert.equal(parts.list()[0].state, 'confirmed');
  assert.equal(parts.kept(1), undefined, 'a confirmed part drops the kept bytes');
  assert.equal(parts.retry(1), false, 'a confirmed part is never sent again');

  parts.start(2, 'b.webm', 2);
  parts.reject(2);
  parts.keep(2, blob, upload);
  assert.equal(parts.retry(2), true, 'a refused part can be sent again');
  assert.equal(parts.list()[1].state, 'sending');
  parts.reset();
  assert.equal(parts.kept(2), undefined);
  assert.deepEqual(parts.list(), []);
});

test('RP-11 resend is manual only and keeps the exact request', () => {
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const resend = main.slice(main.indexOf('private async resendPart('), main.indexOf('private clearRecording('));
  assert.match(resend, /kept\.upload\.url/);
  assert.match(resend, /kept\.upload\.meta/);
  assert.match(resend, /body:kept\.blob/);
  assert.match(resend, /this\.recParts\.retry\(part\)/);
  assert.match(resend, /this\.recParts\.confirm\(part, ?result\.size\)/);
  // Nothing schedules a resend on its own.
  assert.ok(!/setTimeout\([^)]*resendPart|setInterval\([^)]*resendPart/.test(main));
  const begin = main.slice(main.indexOf('private beginPart()'), main.indexOf('private offerFile('));
  assert.match(begin, /this\.recParts\.keep\(part, ?blob, ?upload\)/);
  assert.match(main, /\.onclick = \(\) => \{ void this\.resendPart\(row\.part\); \}/);
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  assert.equal(i18n.split("'rec.part.resend'").length - 1, 2);
});
