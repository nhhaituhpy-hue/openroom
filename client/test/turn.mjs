// From the repository root: node client/test/turn.mjs (Node 22.18+)
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mock } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { renewTurn } from '../src/turn.ts';

mock.timers.enable({ apis: ['setTimeout'] });
const observer = new EventEmitter();
const updates = [];
const transport = { observer, id: 't1', closed: false, updateIceServers: async options => updates.push(options) };
let calls = 0;
let release;
const socket = {
  timeout: () => socket,
  async emitWithAck(event, data) {
    calls++;
    assert.equal(event, 'refreshIceServers');
    assert.equal(data.transportId, transport.id);
    if (calls === 1) throw new Error('temporary timeout');
    if (calls === 3) await new Promise(resolve => { release = resolve; });
    return { ok: true, turnRefreshMs: 150_000, iceServers: [{ urls: ['turn:local.test'] }] };
  },
};
renewTurn(transport, socket, undefined);
renewTurn(transport, socket, 150_000);
mock.timers.tick(149_999);
assert.equal(calls, 0);
mock.timers.tick(1); await setImmediate();
assert.equal(calls, 1);
mock.timers.tick(10_000); await setImmediate();
assert.deepEqual(updates, [{ iceServers: [{ urls: ['turn:local.test'] }] }]);
mock.timers.tick(150_000); await setImmediate();
assert.equal(calls, 3);
transport.closed = true;
observer.emit('close');
release(); await setImmediate();
mock.timers.tick(300_000);
assert.equal(calls, 3);
assert.equal(updates.length, 1);
mock.timers.reset();
console.log('PASS: TURN refresh, retry and in-flight cancellation');
