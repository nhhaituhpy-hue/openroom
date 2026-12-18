# OpenRoom load test

Signaling-level load test — simulates N clients joining a room and creating
WebRTC transports (no real media RTP). See `docs/load-testing.md`.

```bash
npm install
URL=http://127.0.0.1:3000 ROOM=loadtest CLIENTS=500 node signaling-load.mjs
```