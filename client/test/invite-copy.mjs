import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('only the code is written verbatim, and denied or unavailable clipboard is not a success', async () => {
  const { copyCode } = await import('../src/invite-copy.ts');
  const writes = [];
  const clipboard = { async writeText(value) { writes.push(value); } };
  assert.equal(await copyCode('AB12CD', clipboard), true);
  assert.deepEqual(writes, ['AB12CD']);
  assert.equal(await copyCode('', clipboard), false);
  assert.equal(await copyCode('https://example.com/?invite=AB12CD', clipboard), false);
  assert.equal(await copyCode('AB12CD', null), false);
  assert.equal(await copyCode('AB12CD', { async writeText() { throw new Error('denied'); } }), false);
  assert.equal(writes.length, 1);
});

test('admin and meeting code controls are distinct from the guest link control', () => {
  const source = name => readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  assert.match(source('admin'), /await copyCode\(code,/);
  assert.match(source('main'), /await copyCode\(this.inviteCode,/);
  assert.match(source('home'), /\?invite=\$\{b.dataset.copy\}/);
});
