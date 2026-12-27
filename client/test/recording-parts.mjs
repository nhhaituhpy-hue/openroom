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
