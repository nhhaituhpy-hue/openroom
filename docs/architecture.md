# Architecture

OpenRoom is a two-part system: a **signaling + SFU server** (Node.js, mediasoup) and a **web client** (browser, `mediasoup-client`). Signaling and media are cleanly separated.

```
                        ┌─────────────────────────────────────────┐
                        │              VPS / bare metal           │
                        │                                         │
 Browser ──HTTP────────▶│  nginx (client container)               │
   │                    │    ├─ static web pages                  │
   │  WebSocket (socket.io)  └─ /socket.io ──proxy──▶ Node server │
   │                    │                             │          │
   └─────WebRTC────────▶│  mediasoup workers           │          │
      (SRTP/UDP/TCP)    │   ├─ worker 1 (routers)       │          │
        on 52400–52431  │   ├─ worker 2 …               │          │
                        │   └─ worker N                 │          │
                        └─────────────────────────────────────────┘
```

- **Signaling** (socket.io): room join/leave, WebRTC transport setup, producer/consumer lifecycle, chat, presence.
- **Media** (WebRTC/SRTP): flows between the browser and mediasoup (directly by default, or via [self-hosted TURN](turn.md)), **not** through the Node signaling server or nginx. The diagram shows the local Compose range. For remote devices, publish the configured range on a reachable interface and allow it through both firewalls.

## Server components

```
server/src/
├── index.ts                 # HTTP server, /health, /debug, wiring
├── config.ts                # env-driven configuration + media codecs
├── signaling/
│   └── signalingServer.ts   # socket.io protocol
└── sfu/
    ├── SfuManager.ts        # worker pool + room registry (round-robin or least-load)
    ├── workerSelection.ts   # CPU sampling and worker selection helpers
    ├── Room.ts              # one mediasoup Router + forwarding logic
    └── Peer.ts              # one participant's transports/producers/consumers
```

### Single-writer storage

`store.ts` writes private JSON snapshots for settings, rooms, meeting history and recording metadata. `auth.ts` keeps OTPs and sessions in memory and keys sessions by a SHA-256 digest, not by the bearer. Restart requires a fresh login. The optional Drive OAuth vault is encrypted separately using a server environment key. See [migration steps](auth.md#upgrading-an-existing-installation).

### Worker pool & rooms

- `SfuManager` creates one mediasoup **worker** per CPU core (configurable via `MEDIA_WORKERS`).
- Each **room** lives on exactly one worker (assigned by `WORKER_SCHEDULER`, default `round-robin`; `least-load` picks the worker with the lowest recent CPU within a 5-point band and then the smallest current workload score) and owns one **Router**. Rooms are never moved while active. All participants in that room therefore exercise a single worker — size that worker's host accordingly (see [scaling-500.md](scaling-500.md)).
- An empty in-memory router closes after a 30-second grace period. The stored room remains until deletion. [Guest links](invites.md) can expire, be revoked or be replaced independently; waiting guests are not SFU peers.

### Forwarding strategy

A naive SFU forwards every producer to every peer: 500 people = 500 × 499 ≈ 250 000 streams — impossible.

OpenRoom instead does **selective forwarding**:

1. A host or approved guest may publish microphone, camera and screen producers. Listeners do not publish media.
2. An `audioLevelObserver` (interval 400 ms, threshold `AUDIO_LEVEL_THRESHOLD`) measures each mic's volume; a short **hold** (`SPEAKER_HOLD_MS`) prevents speaker flapping.
3. `getSpeakers()` returns participants sorted by loudness (above threshold, or within the hold window).
4. On every recompute (throttled to 150 ms), each peer gets consumers for:
   - **audio** of up to `ACTIVE_SPEAKER_AUDIO_COUNT` speakers (default 3) with `AUDIO_POLICY=fixed`. With `AUDIO_POLICY=adaptive`, rooms of up to 10 admitted peers forward every eligible mic; larger rooms forward 6, 4 or 3 mics at 20, 50 and 100 peers. An eligible host mic is always selected first (speaking hosts, then join order); guests use the normal active-speaker ranking. A previously forwarded microphone gets a 3 dB preference while its last observation is less than 800 ms old. A fresh producer does not inherit the previous microphone’s preference. This does not change playback volume or the camera ranking,
   - **video** of the sticky camera stage (default 6; see below),
   - **screen** of every sharer.
   - The peer's *own* audio/video is never consumed (they see a local video preview).
5. Consumers are diffed and created/closed incrementally, so a speaker change only touches a few streams.

With `FORWARD_POLICY=all` this collapses to "everyone gets everyone" (mesh-like) — correct but only safe for small rooms (≤ ~12).

### Microphone levels and stale samples

`audioLevelObserver` observations are accepted only for the peer's current, open and unpaused microphone. Pausing or closing a microphone clears its last level, hold and 3 dB preference immediately, and a late observation for an inactive or replaced producer is ignored. A microphone that is muted and switched on again therefore needs new speech before it can take a slot back; its previous level alone does not win one.

### Playing forwarded voices in the browser

Each forwarded microphone is played through its own `HTMLAudioElement`, because Chromium may play only the first audio track attached to one element. The recorder keeps receiving the combined remote stream, and the chosen speaker device is applied to every playback element, one switch at a time.

### Active speaker & dominant speaker

- `activeSpeakerObserver` picks the single **dominant speaker** (relayed to clients to highlight the tile).
- `audioLevelObserver` drives the top-N ranking used for actual forwarding.

## Signaling protocol

socket.io events. Request/response pairs use socket.io acknowledgement callbacks (`(resp) => …`).

| Direction | Event | Payload → Ack |
|---|---|---|
| C→S | `join` | Guest: `{ inviteCode, displayName }`; host: `{ role: "host", roomId, displayName }` with a [session cookie](auth.md) on the handshake. Ack includes role, peers, clock and router capabilities, or an error. |
| C→S | `createTransport` | `{ direction: 'send'\|'recv', rtpCapabilities? }` → `{ ok, id, iceParameters, iceCandidates, dtlsParameters, sctpParameters, iceServers?, iceTransportPolicy, turnRefreshMs? }` |
| C→S | `refreshIceServers` | `{ transportId }` → `{ ok, iceServers, turnRefreshMs }` for the caller’s live REST-enabled transport outside breaks. |
| C→S | `connectTransport` | `{ transportId, dtlsParameters }` → `{ ok }` |
| C→S | `produce` | `{ transportId, kind, rtpParameters, appData }` → `{ ok, id }` |
| C→S | `pauseProducer` / `resumeProducer` | `{ producerId }` |
| C→S | `closeProducer` | `{ producerId }` |
| C→S | `setPreferredLayers` | `{ consumerId, spatialLayer, temporalLayer }` |
| C→S | `pauseConsumer` / `resumeConsumer` | `{ consumerId }` / `{ consumerId, spatialLayer?, temporalLayer? }` — pauses hidden video tiles/tabs and resumes visible video at the target layer |
| C→S | `requestConsumerKeyframe` | `{ consumerId }` (rate-limited per video consumer) |
| C→S | `chat` | `{ text }` |
| C→S / S→C | `caption:partial` | `{ lang, text }` (active speaker outside breaks/E2EE) → `{ peerId, displayName, lang, text, ts }` |
| C→S / S→C | `caption:commit` | `{ lang, text, startSec?, endSec? }` → `{ id, peerId, displayName, lang, text, ts, startSec?, endSec? }` |
| S→C | `caption:clear` | — (clears live partial subtitles on break) |
| C→S | `meeting:pause` / `meeting:resume` | Host only. Pause accepts `{ until }` in epoch milliseconds or `null`. |
| S→C | `meeting:state` | Authoritative room clock, including any active break. |
| C→S | `leave` | — |
| S→C | `newConsumer` | `{ consumerId, producerId, kind, rtpParameters, peerId, appData, paused, producerPaused }` (video consumers start `paused: true`) |
| S→C | `consumerClosed` / `consumerPaused` / `consumerResumed` | `{ consumerId }` |
| S→C | `producerClosed` | `{ peerId, producerId }` |
| S→C | `peerJoined` / `peerLeft` | `PeerPublic` / `peerId` |
| S→C | `peerUpdated` | `PeerPublic` — one peer's mic/camera/hand/permission changed |
| S→C | `speakers` | `{ peerIds: string[] }` — who is speaking now (unordered set, top-N) |
| S→C | `dominantSpeaker` | `{ peerId: string\|null }` |
| S→C | `chat` | `{ peerId, displayName, text, ts }` |

See [Peer.publicInfo](../server/src/sfu/Peer.ts) for the roster fields, [auth](auth.md) for moderation events, and [live TinyASR captions & summary gateway](tinyasr-gateway.md) for client-side WASM speech recognition and text-only meeting summaries.

## Media codecs

[Optional E2EE](e2ee.md) uses encoded transforms and limits protected video to single-layer VP8. Ordinary rooms use the following defaults.

`VP8` (preferred for cross-browser 3-layer simulcast with lower software-encode CPU), `VP9`, `H264` (compatibility), and `audio/opus`. Simulcast is enabled on webcam producers (3 scaled spatial layers: `4x`, `2x`, `1x` downscaling with `L1T3`), which lets the SFU send a low-res layer to thumbnail tiles and full-res to the active speaker — the bandwidth saver that pairs with active-speaker forwarding.

## Monitoring

- `GET /health` → `{ ok, workers, rooms, maxPeersPerRoom, forwardPolicy }`
- `GET /debug` (private Node endpoint, not an nginx route) → per-room dump: each peer's transport DTLS/ICE state, producers (with RTP byte counts), and consumers. Useful for diagnosing "no media" issues (e.g. a peer stuck in `dtls: new`).

## Stage and roster at scale

- **Who gets a tile.** Only people who may speak (hosts and approved guests) and
  shared screens. Listeners appear in the roster, so a large class still
  renders a handful of tiles.
- **Which cameras are forwarded.** `Room.updateStage` keeps up to
  `ACTIVE_SPEAKER_VIDEO_COUNT` cameras on a sticky "stage": a camera stays while
  its owner is quiet, a new speaker replaces the longest-silent guest, a host is
  never replaced, and free slots are filled with any camera that is on. People on
  stage also receive the next camera in line, since they do not receive their own.
- **Roster traffic.** Joins, leaves and state changes are sent as one small
  event each (`peerJoined`, `peerLeft`, `peerUpdated`). The full roster is sent
  once, in the `join` ack, together with the current `speakers` and `dominant`.
- **Layers.** The client asks for a simulcast layer that fits each tile
  (`setPreferredLayers`), so thumbnails stay cheap and the main tile is sharp.

`loadtest/classroom-sim.mjs` fills a room with socket-only listeners and
headless-browser guests with a drawn camera, for reviewing the UI with a full room.
