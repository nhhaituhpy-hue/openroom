import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalQueue, planStore, queueEnabled, partKey, QUEUE_MAX_BYTES, QUEUE_MAX_AGE_MS } from '../src/recording-queue.ts';

function memoryStore() {
  const items = new Map();
  return {
    items,
    async put(item, blob) { items.set(item.key, { item, blob }); },
    async get(key) { return items.get(key); },
    async list() { return [...items.values()].map((v) => v.item); },
    async delete(key) { items.delete(key); },
  };
}
const DAY = 24 * 60 * 60 * 1000;
const part = (n, size, savedAt, owner = 'host@example.test') => ({ key: partKey(owner, 's1', n), owner, part: n, name: `p${n}.webm`, size, savedAt, url: '/api/recordings', meta: '{}' });

test('RP-13 the local queue is off unless turned on for this browser', () => {
  assert.equal(queueEnabled(null), false);
  assert.equal(queueEnabled('off'), false);
  assert.equal(queueEnabled('on'), true);
});

test('RP-13 parts expire after seven days and the oldest go first when 500 MB is full', () => {
  const now = 1_000 * DAY;
  const MB = 1024 * 1024;
  assert.equal(QUEUE_MAX_BYTES, 500 * MB);
  assert.equal(QUEUE_MAX_AGE_MS, 7 * DAY);
  const plan = planStore([part(1, 200 * MB, now - 8 * DAY), part(2, 200 * MB, now - 2 * DAY), part(3, 200 * MB, now - DAY)], 200 * MB, now);
  assert.equal(plan.accept, true);
  assert.deepEqual(plan.keys, [part(1, 0, 0).key, part(2, 0, 0).key], 'expired part and then the oldest part are dropped');
  assert.equal(planStore([part(1, 10, now - DAY)], 501 * MB, now).accept, false, 'a part larger than the budget is refused');
});

test('RP-13 a kept part is only visible to the account that recorded it', async () => {
  const store = memoryStore();
  let owner = 'host@example.test';
  const queue = new LocalQueue(store, () => owner);
  const blob = new Blob(['x'.repeat(4)]);
  const item = { ...part(1, 4, Date.now()), key: partKey('host@example.test', 's1', 1) };
  assert.equal(await queue.save(item, blob), true);
  assert.deepEqual((await queue.list()).map((i) => i.part), [1]);
  owner = 'other@example.test';
  assert.deepEqual(await queue.list(), [], 'another account sees nothing');
  assert.equal(await queue.take(item.key), undefined);
  await queue.remove(item.key);
  assert.equal(store.items.size, 1, 'another account cannot delete it');
  owner = 'host@example.test';
  assert.equal((await queue.take(item.key)).blob.size, 4);
  await queue.remove(item.key);
  assert.equal(store.items.size, 0);
});

test('RP-13 saving clears expired parts, keeps within the budget and drops on demand', async () => {
  const store = memoryStore();
  const queue = new LocalQueue(store, () => 'host@example.test');
  const now = 10 * DAY;
  const old = { ...part(1, 3, now - 9 * DAY), key: partKey('host@example.test', 's1', 1) };
  await store.put(old, new Blob(['abc']));
  assert.deepEqual(await queue.list(now), [], 'expired part is hidden');
  await queue.prune(now);
  assert.equal(store.items.size, 0, 'expired part is deleted');
  const fresh = { ...part(2, 3, now), key: partKey('host@example.test', 's1', 2) };
  assert.equal(await queue.save(fresh, new Blob(['abc']), now), true);
  assert.equal(await queue.save({ ...fresh, owner: 'other@example.test' }, new Blob(['abc']), now), false, 'a part for another account is refused');
  assert.equal(await queue.save(fresh, new Blob(['abcd']), now), false, 'size mismatch is refused');
  await queue.clear();
  assert.equal(store.items.size, 0);
});

test('RP-13 nothing in the queue sends a part on its own', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/recording-queue.ts', import.meta.url), 'utf8');
  assert.ok(!/fetch\(/.test(src), 'the queue module never uploads');
  assert.ok(!/setTimeout|setInterval/.test(src), 'no timer retries');
});

test('RP-13 the panel is opt-in, bound to the signed-in account and never sends by itself', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const queue = readFileSync(new URL('../src/recording-queue.ts', import.meta.url), 'utf8');
  assert.match(queue, /export class IdbQueueStore implements QueueStore/);
  assert.match(main, /new LocalQueue\(new IdbQueueStore\(\), \(\) => this\.hostEmail\)/);
  assert.match(main, /queueEnabled\(localStorage\.getItem\(QUEUE_SETTING\)\)/);
  assert.ok(main.includes("localStorage.setItem(QUEUE_SETTING, 'on')"), 'only a click turns it on');
  assert.ok(!/localStorage\.setItem\(QUEUE_SETTING/.test(main.slice(0, main.indexOf('private toggleQueue('))), 'nothing enables it at load');
  const resend = main.slice(main.indexOf('private async resendQueued('), main.indexOf('private async removeQueued('));
  assert.match(resend, /queue\.take\(key\)/);
  assert.match(resend, /await queue\.remove\(key\)/);
  assert.ok(!/setInterval/.test(resend), 'no timer in the resend path');
  assert.equal(main.split('void this.resendQueued(').length - 1, 1, 'only the button starts a resend');
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['rec.queue.turnOn', 'rec.queue.turnOff', 'rec.queue.title', 'rec.queue.remove', 'rec.queue.note']) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
  }
});

test('RP-13 switching the queue on also keeps a part that already failed', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const toggle = main.slice(main.indexOf('private toggleQueue('), main.indexOf('private async loadQueue('));
  assert.match(toggle, /this\.recParts\.kept\(row\.part\)/);
  assert.match(toggle, /void this\.keepLocally\(row\.part, kept\.blob, kept\.upload, this\.recSection\)/);
  assert.match(main, /this\.recSection=this\.recRun\.section/);
});
