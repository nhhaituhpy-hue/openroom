import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowedDomain, sender, mailbox } from '../src/adminFields.ts';

test('sender and domain fields reject a pasted name and address without brackets', () => {
  assert.equal(sender('OpenRoom no-reply@example.com'), false);
  assert.equal(allowedDomain('openroom no-reply@example.com'), false);
  assert.equal(allowedDomain('https://example.com'), false);
  assert.equal(mailbox('admin@-example.com'), false);
  assert.ok(sender('OpenRoom <no-reply@example.com>') && sender('no-reply@example.com'));
  assert.ok(allowedDomain('school.edu.vn') && mailbox('admin@example.com'));
});

test('admin fields keep localized descriptions, with the retention example inside the input', () => {
  const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
  const messages = read('../src/i18n.ts').split('  vi: {');
  assert.equal(messages.length, 2);
  for (const page of ['admin']) {
    const html = read(`../${page}.html`);
    const inputs = [...html.matchAll(/(<(?:input|textarea)\b[^>]*?id="([^"]+)"[^>]*>(?:<\/textarea>)?)\s*(<[^>]+>)/g)];
    assert.ok(inputs.length > 0);
    assert.equal(inputs.length, html.match(/<(?:input|textarea)\b/g).length);
    for (const [, tag, id, next] of inputs) {
      assert.ok(tag.includes(`${id}-example`), id);
      assert.ok(next.includes(`id="${id}-example"`), id);
      const key = next.match(/data-i18n="([^"]+)"/)[1];
      if (id === 'retention-days') {
        assert.ok(tag.includes(`data-i18n-placeholder="${key}"`));
        assert.ok(next.includes('hidden'));
        assert.ok(tag.includes('privacy-help'));
        assert.ok(html.includes('for="retention-days"'));
      }
      assert.ok(messages[0].includes(`'${key}': 'Example:`));
      assert.ok(messages[1].includes(`'${key}': 'Ví dụ:`));
    }
  }
});
