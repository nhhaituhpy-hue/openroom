# OpenRoom

**Self-hosted, open-source video meetings & online classrooms for up to 500 participants in a single room — free, on your own server.**

OpenRoom is a WebRTC Selective Forwarding Unit (SFU) built on [mediasoup](https://mediasoup.org/). It lets you run your own Zoom-style meeting room on a VPS or bare-metal box: no accounts, no per-minute fees, no data leaving your infrastructure.

> 🇻🇳 [Tài liệu tiếng Việt](#tiếng-việt) ở cuối trang.

---

## Why OpenRoom?

| | OpenRoom | Hosted services |
|---|---|---|
| Cost | Free (MIT) | Per-user / per-minute |
| Data | Stays on your server | Third-party cloud |
| 500 in one room | ✅ active-speaker forwarding | Usually capped (25–100) |
| Customizable | Fully (source included) | No |

The trick that makes **500 people in a single room** possible is *active-speaker forwarding*: the SFU does not mesh everyone to everyone (O(N²), impossible at scale). It forwards only the loudest N speakers' audio/video (N = 3 audio, 6 video by default) plus any screen share, and every participant sees their own preview locally. This is the same model Jitsi/Zoom use for large rooms.

## Features

- 🎥 **WebRTC video + audio** with VP9 / VP8 / H264 and Opus
- 🗣️ **Active-speaker forwarding** — scales to 500 concurrent participants in one room
- 🖥️ **Screen sharing** (always forwarded as the "stage")
- 💬 **Text chat** + live participant list with mute/camera status
- 🎚️ **Simulcast** (3 layers) so thumbnail tiles cost little bandwidth
- 🔇 **Mute / camera on-off / leave** controls
- 🐳 **One-command Docker Compose** deployment + manual setup
- 📊 **`/health`** and **`/debug`** endpoints for monitoring
- 🔒 Optional shared room password

## Architecture

```
Browser ──WebSocket signaling──▶ Node.js server (socket.io)
   │                                     │
   │  WebRTC (SRTP/UDP)                  │ manages rooms, transports,
   └──────────────▶ mediasoup SFU ◀──────┘ producers, consumers,
                   (worker pool)         active-speaker observers
```

- **`server/`** — Node.js + TypeScript: socket.io signaling, room management, and the mediasoup SFU (worker pool, one router per room, active-speaker + audio-level observers).
- **`client/`** — Vanilla TypeScript + Vite: `mediasoup-client` in the browser, video grid, chat, controls.
- **`loadtest/`** — signaling-level load test (simulate N participants).
- **`docs/`** — architecture, deployment, and the 500-user scaling guide.

See [docs/architecture.md](docs/architecture.md) for the full design and the signaling protocol.

## Quick start (Docker Compose)

```bash
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom

# 1. Set your server's public IP (required for media to work behind NAT)
cp .env.example .env
#    edit .env → ANNOUNCED_IP=<your public IP>

# 2. Open the media port range on your firewall (UDP + TCP)
#    default: 40000–49999 (see docs/deployment.md)

# 3. Start
docker compose up -d --build
```

Open `http://<your-server-ip>/`, enter a name and a room name, and share the link. Anyone with the link can join.

## Manual setup (no Docker)

```bash
# Server
cd server
npm install
npm run build
ANNOUNCED_IP=<public-ip> node dist/index.js

# Client (dev)
cd client
npm install
npm run dev
```

## Configuration

All settings come from environment variables (see [.env.example](.env.example)):

| Variable | Default | Description |
|---|---|---|
| `ANNOUNCED_IP` | *(empty)* | Public IP/hostname advertised in ICE candidates — **required** behind NAT |
| `MAX_PEERS_PER_ROOM` | `500` | Hard cap per room |
| `FORWARD_POLICY` | `active-speakers` | `active-speakers` (scales) or `all` (small rooms) |
| `ACTIVE_SPEAKER_VIDEO_COUNT` | `6` | How many speakers' video is forwarded |
| `ACTIVE_SPEAKER_AUDIO_COUNT` | `3` | How many speakers' audio is forwarded |
| `RTC_MIN_PORT` / `RTC_MAX_PORT` | `40000` / `49999` | WebRTC media port range |
| `MEDIA_WORKERS` | CPU cores | mediasoup workers |
| `ROOM_PASSWORD` | *(empty)* | Optional shared password for all rooms |

## Reaching 500 participants

500 in one room is **real** with OpenRoom, but it needs the right hardware and config. The full sizing math (bandwidth, CPU, RAM) is in [docs/scaling-500.md](docs/scaling-500.md). Headlines:

- **Active-speaker forwarding** is what makes it possible — you never relay 500×499 streams.
- A single room lives on **one mediasoup worker**, so size that worker's machine: for 500 people, plan a **16–32 vCPU / 32–64 GB RAM / ~1 Gbps** box.
- Open the full `RTC_MIN_PORT…RTC_MAX_PORT` range (2 ports per participant) and set `ANNOUNCED_IP`.
- `loadtest/` verifies the signaling path; see [docs/load-testing.md](docs/load-testing.md) for a full-media benchmark plan.

## Documentation

- [Architecture](docs/architecture.md) — components, forwarding strategy, signaling protocol
- [Deployment](docs/deployment.md) — VPS setup, firewall, TLS, TURN, hardening
- [Scaling to 500](docs/scaling-500.md) — how active-speaker forwarding works + tuning
- [Capacity planning](docs/capacity-planning.md) — bandwidth/CPU/RAM tables
- [Load testing](docs/load-testing.md) — how to benchmark real media throughput

## License

MIT — see [LICENSE](LICENSE). Built on [mediasoup](https://mediasoup.org/) (ISC) and [socket.io](https://socket.io/) (MIT).

---

## Tiếng Việt

**OpenRoom** — nền tảng họp/lớp học trực tuyến **tự host, mã nguồn mở**, chịu được **500 người trong một phòng** — miễn phí, chạy trên VPS/máy chủ của chính bạn.

### Vì sao dùng OpenRoom?

- **Miễn phí hoàn toàn** (giấy phép MIT), dữ liệu nằm trên máy chủ của bạn.
- **500 người / 1 phòng** nhờ *active-speaker forwarding*: SFU chỉ chuyển tiếp audio/video của N người đang nói to nhất (mặc định 3 audio, 6 video) + màn hình chia sẻ, thay vì nối mọi người với nhau (O(N²)).
- Đầy đủ tính năng: video/audio WebRTC, chia sẻ màn hình, chat, danh sách người tham gia, tắt/bật mic-camera.

### Chạy nhanh

```bash
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
cp .env.example .env   # sửa ANNOUNCED_IP = IP public của máy chủ
docker compose up -d --build
```

Mở `http://<IP-server>/`, nhập tên + tên phòng là xong.

### Kiến trúc

- **`server/`** — Node.js + TypeScript: signaling (socket.io) + SFU mediasoup (worker pool, 1 router/phòng, observer nhận diện người nói).
- **`client/`** — TypeScript + Vite + `mediasoup-client`.
- **`loadtest/`** — test tải tầng signaling.

Chi tiết kiến trúc và giao thức signaling xem [docs/architecture.md](docs/architecture.md). Hướng dẫn mở rộng lên 500 người (phần cứng, băng thông, cấu hình) xem [docs/scaling-500.md](docs/scaling-500.md) và [docs/capacity-planning.md](docs/capacity-planning.md).