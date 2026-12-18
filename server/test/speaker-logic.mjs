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
  observer: { on() {} },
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

// A small level change at the last audio slot must not rebuild consumers.
const audioRoom = new Room('audio');
await audioRoom.init(worker);
const limit = config.activeSpeakerAudioCount;
const voices = Array.from({length: limit + 1}, (_, i) => {
  const voice = new Peer('voice-' + i, 'Speaker ' + i);
  const mic = fakeProducer('audio');
  voice.producers.set(mic.id, mic);
  audioRoom.addPeer(voice);
  return voice;
});
let forwarded = [];
audioRoom.applyForwardingForPeer = (_peer, audio) => { forwarded = audio; };
const incumbent = voices[limit - 1];
const challenger = voices[limit];
function frame(level) {
  for (const p of voices) {
    p.lastVolumeAt = Date.now();
    p.lastAudioLevel = p === incumbent ? -25 : p === challenger ? level : -10;
  }
  audioRoom.recompute();
  if (forwarded.length > limit) throw Error('audio budget exceeded');
}
frame(-26);
let switches = 0;
let previous = forwarded.includes(incumbent);
for (let i = 0; i < 20; i++) {
  frame(i % 2 ? -26 : -24);
  if (forwarded.includes(incumbent) !== previous) switches++;
  previous = forwarded.includes(incumbent);
}
console.log('near-tie audio replacements:', switches);
assert(switches === 0 && previous, '1 dB jitter does not swap the last audio slot');
frame(-19);
assert(forwarded.includes(challenger) && !forwarded.includes(incumbent), 'clear new speaker takes the slot');
challenger.audioProducer.paused = true;
frame(-15);
assert(!forwarded.includes(challenger) && forwarded.includes(incumbent), 'muting frees the slot');
challenger.audioProducer.paused = false;
incumbent.audioProducer.closed = true;
frame(-26);
assert(forwarded.includes(challenger) && !forwarded.includes(incumbent), 'closed microphone cannot keep its slot');
for (const p of voices) p.lastVolumeAt = 0;
audioRoom.recompute();
assert(forwarded.length === 0, 'no audio retained after silence');

// --- Stage (which cameras are forwarded) ----------------------------------
// Everyone below has a camera on; nobody is speaking yet.
const stageRoom = new Room('stage');
await stageRoom.init(worker);
const mk = (id, role = 'guest') => {
  const p = new Peer(id, id, role);
  const cam = fakeProducer('video');
  p.producers.set(cam.id, cam);
  const mic = fakeProducer('audio');
  p.producers.set(mic.id, mic);
  stageRoom.addPeer(p);
  return p;
};
const teacher = mk('teacher', 'host');
const students = Array.from({ length: 8 }, (_, i) => mk(`s${i}`));
const max = config.activeSpeakerVideoCount;

let stage = stageRoom.updateStage([]).map((p) => p.id);
assert(stage.length === max, `silent room still fills ${max} camera slots`);
assert(stage[0] === 'teacher', 'host gets the first free slot');

const before = [...stage];
stage = stageRoom.updateStage([]).map((p) => p.id);
assert(stage.join() === before.join(), 'stage is stable while nothing changes');
assert(stageRoom.stageBench && !stage.includes(stageRoom.stageBench.id), 'next camera in line is kept for people who are on stage');

// A student who is off stage starts speaking: they replace the longest-silent guest.
const offStage = students.find((p) => !stage.includes(p.id));
stageRoom.peers.get(stage[1]).lastSpokeAt = 5; // spoke long ago
stageRoom.peers.get(stage[2]).lastSpokeAt = 1; // spoke even longer ago -> victim
for (const id of stage.slice(3)) stageRoom.peers.get(id).lastSpokeAt = 50;
const victimId = stage[2];
stage = stageRoom.updateStage([offStage]).map((p) => p.id);
assert(stage.includes(offStage.id), 'new speaker gets on stage');
assert(!stage.includes(victimId), 'longest-silent guest gives up the slot');
assert(stage.includes('teacher'), 'silent host keeps the slot');

// Every guest on stage is talking and one more starts: the host is still not replaced.
const talking = stage.filter((id) => id !== 'teacher').map((id) => stageRoom.peers.get(id));
const another = students.find((p) => !stage.includes(p.id));
stage = stageRoom.updateStage([...talking, another]).map((p) => p.id);
assert(stage.includes('teacher'), 'host is never replaced, even when every guest is talking');
assert(!stage.includes(another.id), 'no slot is taken from someone who is talking');
assert(stage.indexOf(offStage.id) === 2, 'replacement keeps the slot position');
assert(stage.length === max, 'stage never exceeds the cap');

// Camera off -> slot is freed and refilled.
const leaving = stage[1];
for (const prod of stageRoom.peers.get(leaving).producers.values()) if (prod.kind === 'video') prod.closed = true;
stage = stageRoom.updateStage([]).map((p) => p.id);
assert(!stage.includes(leaving) && stage.length === max, 'camera off frees the slot and it is refilled');

console.log('\nALL SPEAKER-LOGIC TESTS PASSED');
worker.close();
process.exit(0);