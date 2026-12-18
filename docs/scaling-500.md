# Scaling to 500 participants in one room

This is OpenRoom's headline capability. It works, but only because of a specific forwarding model and correctly sized hardware. This document explains both.

## The problem

A mesh (everyone ↔ everyone) is O(N²). At 500 participants that is ~250 000 concurrent media streams — no server or client can handle it, and neither can a viewer's downstream bandwidth.

## The solution: active-speaker forwarding

OpenRoom does **not** relay every stream. It relays:

- **Audio** of the top `ACTIVE_SPEAKER_AUDIO_COUNT` speakers (default **3**).
- **Video** of the top `ACTIVE_SPEAKER_VIDEO_COUNT` speakers (default **6**).
- **Screen share** of every sharer (usually 1).

Every participant always sees their own camera locally (zero server cost), so a silent participant watching a lecture sees the current speaker(s) + the presentation + themselves — exactly what a 500-person webinar or lecture hall needs.

```
500 participants ──▶ SFU ──▶ each receives ≈ 3 audio + 6 video + 1 screen
                                   ≈ 10 inbound streams (not 499)
```

### How "who is speaking" is decided

1. Each mic is added to an `audioLevelObserver` (interval 400 ms).
2. When a participant's volume crosses `AUDIO_LEVEL_THRESHOLD` (default −50 dBov), they enter the speaker set for `SPEAKER_HOLD_MS` (default 1.5 s) — the hold prevents flicker during natural pauses.
3. Speakers are ranked by loudness; the top-N drive forwarding.
4. The `activeSpeakerObserver` additionally picks a single **dominant speaker** (for UI highlighting).

The consumer set is **diffed** on every recompute (throttled to 150 ms), so a speaker change only adds/removes a handful of streams, not the whole room.

### Simulcast keeps thumbnail cost low

Webcam producers publish 3 simulcast layers (≈100 / 300 / 900 kbps). The SFU sends the low layer to small tiles and can step up to the full layer for the dominant speaker. The current client consumes the **lowest spatial layer by default** (verified: remote tiles decode at ≈320p), which is bandwidth-optimal for thumbnails; per-tile `setPreferredLayers` (already wired in the signaling layer) is the next step to step up to full-res for the dominant speaker.

## Sizing for 500 in one room

Because a single room lives on **one mediasoup worker**, the effective limit is a single machine's throughput. Target:

| Resource | 500 participants | Notes |
|---|---|---|
| CPU | **16–32 vCPU** | Mediasoup is C++; RTP switching is cheap, but SRTP crypto + simulcast add up. |
| RAM | **32–64 GB** | Comfortable; memory per participant is modest but buffer/transport overhead grows. |
| Network | **~1 Gbps** | See the bandwidth math below. |
| Kernel | 6.x (any modern distro) | Needed for mediasoup prebuilt worker binaries. |

### Bandwidth math (server egress dominates)

Each participant sends 1 audio (~40 kbps) + 1 simulcast video (~100–900 kbps). The server re-sends only the active-speaker set.

- **Ingress**: 500 × (40 kbps + ~900 kbps worst-case) ≈ **470 Mbps**.
- **Egress per viewer**: ~3 audio (120 kbps) + ~6 video (top layer ~900 kbps each ≈ 5.4 Mbps) + screen (~3 Mbps) ≈ **~8.5 Mbps**.
- **Total egress**: 500 × 8.5 Mbps ≈ **4.25 Gbps** — this is the real bottleneck.

To actually serve 500 concurrent viewers you must reduce egress per viewer:

1. **Lower `ACTIVE_SPEAKER_VIDEO_COUNT`** (e.g. 4 instead of 6).
2. **Cap the top simulcast layer** (e.g. 600 kbps) in `client/src/main.ts`.
3. **Prefer VP9 SVC** and send low spatial layers to non-speaking tiles.
4. For a pure webinar (one lecturer), `ACTIVE_SPEAKER_AUDIO_COUNT=1` and 1–2 videos makes 500 viewers fit in **~1 Gbps**.

A single 1 Gbps box comfortably handles the **lecture/webinar** pattern (the actual 500-user use case). The "6 simultaneous speakers in HD" pattern is the worst case — size bandwidth accordingly.

## Multi-node (roadmap)

A single room is bound to one worker/machine today. Horizontal scaling for *many* rooms is already natural (rooms are independent, `MEDIA_WORKERS` spreads them across cores; multiple machines can each run the server and be fronted by a load balancer, with room affinity by room id). Multi-node **single-room** scaling (cascading SFUs via mediasoup `pipeToRouter`) is a documented extension point but not implemented — see the roadmap in the issue tracker.

## Tuning checklist

| Knob | Default | Guidance |
|---|---|---|
| `ACTIVE_SPEAKER_VIDEO_COUNT` | 6 | 4 for webinars, 6 for panels |
| `ACTIVE_SPEAKER_AUDIO_COUNT` | 3 | 1 for strict lecture, 3–5 for discussion |
| `AUDIO_LEVEL_THRESHOLD` | −50 | Lower (e.g. −60) makes it easier to become a speaker |
| `SPEAKER_HOLD_MS` | 1500 | Higher = fewer speaker switches, more audio overlap |
| `MAX_PEERS_PER_ROOM` | 500 | Raise/drop as needed |
| Simulcast bitrates | 100/300/900 kbps | Cap the top layer for bandwidth-limited boxes |

## Verification

- `loadtest/` proves the signaling path and transport allocation scale (500 clients = 1000 transports, 0 failures in testing).
- `server/test/speaker-logic.mjs` unit-tests the speaker ranking/hold logic.
- Real media throughput must be benchmarked per hardware — see [load-testing.md](load-testing.md).