import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readWebhook } from '../src/webhook-model.ts';

test('RP-58 the webhook form reads settings and deliveries and keeps the test and save requests right', () => {
  const view = readWebhook({ enabled: true, url: 'https://n8n.example.test/webhook/x', revision: 'r1',
    deliveries: [{ at: 1700000000000, eventId: 'evt_1', ok: true, status: 200, error: null, test: false },
      { at: 1700000001000, eventId: 'evt_test_2', ok: false, status: 500, error: 'http-500', test: true }, null, 'x'] });
  assert.equal(view.enabled, true);
  assert.equal(view.deliveries.length, 2);
  assert.equal(view.deliveries[1].test, true);
  assert.equal(view.deliveries[1].status, 500);
  for (const bad of [null, {}, { enabled: 'yes', url: '', revision: 'r' }, { enabled: true, url: 5, revision: 'r' }]) assert.equal(readWebhook(bad), null);
  const source = readFileSync(new URL('../src/webhook.ts', import.meta.url), 'utf8');
  assert.ok(source.includes("JSON.stringify({ enabled: enabledEl.checked, url: urlEl.value.trim(), revision: current.revision })"));
  assert.ok(source.includes("'/api/admin/webhook/test'"));
  assert.ok(source.includes("t('webhook.testOk'") && source.includes("'webhook.blocked'") && source.includes("t('webhook.noUrl')"));
  assert.ok(source.includes('d.eventId'), 'the delivery list shows the event id');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['webhook-url', 'webhook-enabled', 'webhook-save', 'webhook-test', 'webhook-deliveries', 'webhook-status']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('id="webhook-url-example"'), 'the URL example sits under the field');
  assert.ok(html.includes('data-i18n="webhook.note"'));
});
