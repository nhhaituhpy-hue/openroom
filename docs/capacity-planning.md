# Capacity planning

Reference numbers for sizing a VPS/bare-metal box. All figures are per-server and assume `FORWARD_POLICY=active-speakers` (the default), Opus audio, and simulcast video.

## Per-participant baseline

| Stream | Bitrate (typical) | Notes |
|---|---|---|
| Audio (Opus) | ~40 kbps | Up/down |
| Video — low layer | ~100 kbps | simulcast layer 1 |
| Video — mid layer | ~300 kbps | simulcast layer 2 |
| Video — high layer | ~900 kbps | simulcast layer 3 |
| Screen share | ~1.5–3 Mbps | presentation |

## Server bandwidth

### Ingress (participants → server)

Worst case (everyone publishing the full simulcast set):

`500 × (40 kbps + 100 + 300 + 900 kbps) ≈ 670 Mbps`

In practice most participants send 1–2 layers at a time, so plan **~500 Mbps** ingress.

### Egress (server → participants) — the dominant cost

With the default policy (3 audio + 6 video + 1 screen per viewer):

`(3 × 40) + (6 × 900) + 3000 ≈ 8.5 Mbps per viewer`

| Room size | Total egress (3+6+screen) | Egress, webinar mode (1 audio + 2 video + screen) |
|---|---|---|
| 50 | ~425 Mbps | ~180 Mbps |
| 100 | ~850 Mbps | ~360 Mbps |
| 250 | ~2.1 Gbps | ~900 Mbps |
| 500 | ~4.25 Gbps | ~1.8 Gbps |

**Conclusion:** 500 simultaneous viewers is a *bandwidth* problem, not a CPU problem. Webinar/lecture configuration fits on a 1 Gbps box; a 500-person "everyone can talk in HD" room needs multi-gigabit or a lower video tier.

## CPU

Mediasoup is C++ and handles RTP switching efficiently. Rough guidance:

| Concurrent participants | vCPU |
|---|---|
| ≤ 50 | 2–4 |
| 100 | 4–8 |
| 250 | 8–16 |
| 500 | 16–32 |

## RAM

Mediasoup memory per participant is modest (tens of MB with transport/producer buffers). 500 participants run comfortably in **16–32 GB**; allocate 32–64 GB for headroom and OS page cache.

## Ports

Each participant needs **one UDP + one TCP port** in the RTC range:

- `RTC_MAX_PORT − RTC_MIN_PORT + 1 ≥ 2 × MAX_PEERS_PER_ROOM` (plus margin).
- Default `40000–49999` (10 000 ports) supports 500 participants with room to spare.

## Disk

Negligible (source + Docker images ≈ a few hundred MB). No recording is built in.

## Quick reference table

| Target | vCPU | RAM | Network | RTC ports | Example |
|---|---|---|---|---|---|
| 25 | 2 | 4 GB | 100 Mbps | 40000–40100 | DigitalOcean basic |
| 100 | 8 | 16 GB | 1 Gbps | 40000–40500 | mid VPS |
| 250 | 16 | 32 GB | 1–2 Gbps | 40000–41000 | bare metal |
| 500 (webinar) | 16–32 | 32–64 GB | 1 Gbps | 40000–42000 | large dedicated box |
| 500 (full duplex) | 32 | 64 GB | 5 Gbps | 40000–49999 | multi-Gbps dedicated |