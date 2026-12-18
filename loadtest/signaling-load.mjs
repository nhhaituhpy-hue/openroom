// OpenRoom signaling-level load test.
//
// Simulates N clients that each: connect over socket.io, join a room, and
// create a send + receive WebRTC transport. This exercises the signaling
// path, room management and mediasoup transport allocation — but NOT real
// audio/video RTP (that requires real producers/consumers; see
// docs/load-testing.md for a full-media benchmark plan).
//
// Usage:
//   URL=http://127.0.0.1:3000 ROOM=loadtest CLIENTS=200 node signaling-load.mjs

import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://127.0.0.1:3000';
const ROOM = process.env.ROOM || 'loadtest';
const N = Number(process.env.CLIENTS || 50);

// Minimal, valid RTP capabilities (matches server mediaCodecs).
const rtpCapabilities = {
  codecs: [
    { mimeType: 'audio/opus', kind: 'audio', clockRate: 48000, channels: 2, preferredPayloadType: 100 },
    { mimeType: 'video/VP8', kind: 'video', clockRate: 90000, preferredPayloadType: 101 },
    { mimeType: 'video/VP9', kind: 'video', clockRate: 90000, preferredPayloadType: 102 },
  ],
  headerExtensions: [],
};

function joinOne(i) {
  return new Promise((resolve) => {
    const socket = io(URL, { transports: ['websocket'], reconnection: false });
    const t0 = Date.now();
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      socket.close();
      resolve(r);
    };
    socket.on('connect_error', (e) => finish({ ok: false, err: e.message }));
    socket.on('connect', () => {
      socket.emit('join', { roomId: ROOM, displayName: `peer-${i}` }, (resp) => {
        if (!resp || resp.error) return finish({ ok: false, err: resp?.error ?? 'no-ack' });
        socket.emit('createTransport', { direction: 'send' }, (t1) => {
          if (!t1 || t1.error) return finish({ ok: false, err: t1?.error ?? 'no-ack' });
          socket.emit('createTransport', { direction: 'recv', rtpCapabilities }, (t2) => {
            if (!t2 || t2.error) return finish({ ok: false, err: t2?.error ?? 'no-ack' });
            finish({ ok: true, ms: Date.now() - t0 });
          });
        });
      });
    });
  });
}

async function main() {
  console.log(`connecting ${N} clients to ${URL} (room=${ROOM}) ...`);
  const t0 = Date.now();
  const results = await Promise.all(Array.from({ length: N }, (_, i) => joinOne(i)));
  const totalMs = Date.now() - t0;
  const ok = results.filter((r) => r.ok);
  const fail = results.filter((r) => !r.ok);

  console.log(`\nfinished in ${totalMs} ms`);
  console.log(`  ok     : ${ok.length}`);
  console.log(`  fail   : ${fail.length}`);
  console.log(`  rate   : ${(ok.length / (totalMs / 1000)).toFixed(1)} joins/sec`);
  if (ok.length) {
    const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
    console.log(`  latency: p50=${ms[Math.floor(ms.length / 2)]}ms p95=${ms[Math.floor(ms.length * 0.95)]}ms max=${ms[ms.length - 1]}ms`);
  }
  if (fail.length) {
    console.log('  sample errors:', fail.slice(0, 5).map((f) => f.err));
  }
  process.exit(ok.length > 0 ? 0 : 1);
}

main();