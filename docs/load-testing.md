# Load testing

Two complementary tests are included, plus guidance for full-media benchmarking.

## 1. Signaling load test (included)

`loadtest/signaling-load.mjs` simulates N clients that connect over socket.io, join a room, and create send + receive WebRTC transports. It exercises signaling, room management, and mediasoup transport allocation — but **not** real audio/video RTP.

```bash
cd loadtest
npm install

# Start the server first (see README), then:
URL=http://127.0.0.1:3000 ROOM=loadtest CLIENTS=500 node signaling-load.mjs
```

Example output (500 clients, one room, this project's CI):

```
finished in 4130 ms
  ok     : 500
  fail   : 0
  rate   : 121.1 joins/sec
  latency: p50=3489ms p95=4099ms max=4113ms
```

### What the latency means

A **simultaneous burst** of 500 joins serializes on the single room's worker — hence p50 ≈ 3.5 s in the worst-case burst. Real-world joins are spread out and feel instant. To smooth bursts, rate-limit `/socket.io` at the reverse proxy (see [deployment.md](deployment.md)) or stagger clients.

## 2. Speaker-logic unit test (included)

`server/test/speaker-logic.mjs` tests the active-speaker ranking + hold logic directly (no browser needed, since headless browsers cannot produce real audio RTP):

```bash
cd server
npm run build
node test/speaker-logic.mjs
```

## 3. Full-media benchmark (guide)

Signaling tests can't measure RTP throughput. For real media capacity, benchmark with headless browsers under CPU/bandwidth load:

1. **Headless Chrome pool** (e.g. Playwright) with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` so each instance publishes synthetic video/audio without hardware.
2. Point N instances at the same room and measure:
   - server egress/ingress (`ifstat`/`nload`), CPU (`htop`), and mediasoup stats via `GET /debug` (producer byte counts).
   - per-viewer received bitrate and freeze/quality via `getStats()`.
3. Ramp 50 → 100 → 250 → 500 and confirm the server egress matches the [capacity model](capacity-planning.md).

A lighter single-machine smoke test: two browser tabs with fake devices joining the same room and confirming each renders the other's video (this is how the project's own E2E verification confirms the relay path).

## Interpreting `GET /debug`

`curl http://localhost:3000/debug` dumps every room: per peer, the send/recv transport `dtls`/`ice` state, and each producer's RTP byte count. A producer with `stats: null` is not sending RTP (usually a client-side capture problem); a peer stuck at `dtls: new` never completed its DTLS handshake (usually ICE/`ANNOUNCED_IP`/firewall).