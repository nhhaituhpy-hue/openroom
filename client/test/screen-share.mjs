import assert from 'node:assert/strict';
import test from 'node:test';
import { ScreenShare } from '../src/screen-share.ts';

function fixture() {
  const events = [], tracks = [], producers = [];
  const share = new ScreenShare();
  const capture = async () => {
    const track = { readyState: 'live', stop() { this.readyState = 'ended'; } };
    tracks.push(track);
    return track;
  };
  const produce = async (track, shareId) => {
    const p = { id: 'screen', track, shareId, close() { this.closed = true; } };
    producers.push(p);
    return p;
  };
  const end = (shareId, producerId) => events.push({ shareId, producerId });
  const start = () => share.start(capture, produce, end);
  return { share, events, tracks, producers, capture, produce, end, start };
}

test('grant alone never captures, explicit click starts one screen and browser stop consumes it', async () => {
  const { share, events, tracks, producers, start } = fixture();
  await start();
  assert.equal(tracks.length, 0);
  share.allow('first');
  assert.equal(tracks.length, 0);
  await Promise.all([start(), start()]);
  assert.equal(tracks.length, 1);
  assert.equal(producers[0].shareId, 'first');
  tracks[0].onended();
  assert.equal(producers[0].closed, true);
  assert.deepEqual(events, [{ shareId: 'first', producerId: 'screen' }]);
  await start();
  assert.equal(tracks.length, 1);
});

test('picker cancellation spends the grant; revocation discards even late picker and producer results', async () => {
  const { share, tracks, events, producers, capture, produce, end, start } = fixture();
  share.allow('first');
  await share.start(async () => { throw Error('cancelled'); }, produce, end);
  await start();
  assert.equal(tracks.length, 0);
  assert.equal(events[0].shareId, 'first');
  share.allow('second');
  const late = start();
  share.reset();
  share.allow('third');
  await late;
  assert.equal(tracks[0].readyState, 'ended');
  assert.equal(producers.length, 0);
  const pending = share.start(capture, produce, end);
  await Promise.resolve();
  share.reset();
  assert.equal(tracks[1].readyState, 'ended');
  await pending;
  assert.ok(producers[0].closed);
  assert.equal(share.producer, null);
});
