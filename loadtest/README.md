# OpenRoom load tests

Two tests live here:

- **`signaling-load.mjs`** — simulates N clients joining a room and creating
  WebRTC transports (no real media RTP). See `docs/load-testing.md`.
- **`auth-flow.mjs`** — exercises the full access model: host/guest join,
  invite-code gating, raise-hand → approve → revoke.

```bash
npm install

# Signaling load
URL=http://127.0.0.1:3000 ROOM=loadtest CLIENTS=500 node signaling-load.mjs

# Auth flow (needs a configured admin + a created room)
URL=http://127.0.0.1:3000 ROOMID=<roomId> INVITE=<code> TOKEN=<sessionToken> node auth-flow.mjs
```