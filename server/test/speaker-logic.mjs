// Direct unit test of Room's speaker-detection + forwarding-policy logic,
// bypassing the browser (which can't produce audio RTP headlessly).
// Verifies the code we wrote: volume tracking -> speakerHold -> getSpeakers.
//
// Run:  node test/speaker-logic.mjs   (from the server/ directory, after `npm run build`)
import * as mediasoup from 'mediasoup';
import { Room } from '../dist/sfu/Room.js';
import { Peer } from '../dist/sfu/Peer.js';
import { config } from '../dist/config.js';

const worker = await mediasoup.createWorker({ logLevel: 'error' });
const room = new Room('test');
await room.init(worker);

const fakeProducer = (kind) => ({
  kind,
  appData: { mediaType: kind === 'audio' ? 'mic' : 'webcam' },
  closed: false,
  paused: false,
  id: Math.random().toString(36).slice(2),
  close() {},
});

const p1 = new Peer('p1', 'Alice');
const p2 = new Peer('p2', 'Bob');
const p3 = new Peer('p3', 'Carol');
room.addPeer(p1);
room.addPeer(p2);
room.addPeer(p3);

// Give each peer an audio producer and register producer->peer mapping.
for (const p of [p1, p2, p3]) {
  const prod = fakeProducer('audio');
  p.producers.set(prod.id, prod);
  room.producerPeer.set(prod.id, p.id);
}

// Simulate the audioLevelObserver 'volumes' event: Alice loud, Bob soft, Carol silent.
const now = Date.now();
p1.lastAudioLevel = -5;
p1.lastVolumeAt = now;
p2.lastAudioLevel = -45;
p2.lastVolumeAt = now;
p3.lastAudioLevel = -127;
p3.lastVolumeAt = now;
room.speakerHold.set('p1', now + config.speakerHoldMs);
room.speakerHold.set('p2', now + config.speakerHoldMs);

const speakers = room.getSpeakers().map((p) => p.id);
console.log('getSpeakers (expect ["p1","p2"]):', JSON.stringify(speakers));

const assert = (cond, msg) => {
  if (!cond) {
    console.error('FAIL:', msg);
    process.exit(1);
  }
  console.log('PASS:', msg);
};

assert(speakers[0] === 'p1', 'loudest speaker first');
assert(speakers.includes('p2'), 'soft speaker included (above threshold)');
assert(!speakers.includes('p3'), 'silent peer excluded');

// After speakerHold expires and levels go stale, no speakers remain.
room.speakerHold.clear();
p1.lastVolumeAt = 0;
p2.lastVolumeAt = 0;
const speakers2 = room.getSpeakers().map((p) => p.id);
assert(speakers2.length === 0, 'speakers cleared after hold expiry + stale levels');

console.log('\nALL SPEAKER-LOGIC TESTS PASSED');
worker.close();
process.exit(0);