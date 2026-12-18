# OpenRoom

**Self-hosted, open-source video meetings & online classrooms for up to 500 participants in a single room — free, on your own server.**

OpenRoom is a WebRTC Selective Forwarding Unit (SFU) built on [mediasoup](https://mediasoup.org/). Deploy it on your VPS or bare-metal box and run your own Zoom-style rooms: business **OTP login** for hosts, **invite codes** for guests, and a **raise-hand → approve** flow for who may speak. No per-minute fees, no data leaving your infrastructure.

> 🇻🇳 [Tài liệu tiếng Việt](#tiếng-việt) ở cuối trang.

---

## How access works

| Role | How they get in | Can speak |
|---|---|---|
| **Host** (giáo viên, doanh nghiệp) | Business email → 6-digit **OTP** (via Resend) | ✅ immediately |
| **Guest** (học viên, khách) | **Invite code** only — no account | ❌ listen-only, until they **raise a hand** and the host approves |

The **first** time you deploy, there is no admin yet: open **`/admin`**, set the admin email and the business domain(s) allowed to host rooms (e.g. `cnsvn.com`, or `*`). From then on `/admin` is the admin dashboard. See [docs/auth.md](docs/auth.md) for the full model.

## Why OpenRoom?

| | OpenRoom | Hosted services |
|---|---|---|
| Cost | Free (MIT) | Per-user / per-minute |
| Data | Stays on your server | Third-party cloud |
| 500 in one room | ✅ active-speaker forwarding | Usually capped (25–100) |
| Access control | ✅ OTP + invite codes + hand-raise | Locked into their model |
| Customizable | Fully (source included) | No |

The trick that makes **500 people in a single room** possible is *active-speaker forwarding*: the SFU does not mesh everyone to everyone (O(N²), impossible at scale). It forwards only the loudest N speakers' audio/video (N = 3 audio, 6 video by default) plus any screen share, and every participant sees their own preview locally. This is the same model Jitsi/Zoom use for large rooms.

## Features

- 🔐 **Business OTP login** (Resend, free tier) — hosts authenticate with their company email
- 🎟️ **Invite codes** — anyone with the code joins; guests are listen-only
- ✋ **Raise-hand → approve** — hosts grant/revoke each guest's mic & camera
- 🖥️ **`/admin` dashboard** — first-run setup (admin email + allowed domains), view/close rooms
- 🎥 **WebRTC video + audio** (VP9 / VP8 / H264 / Opus) + **screen sharing**
- 🗣️ **Active-speaker forwarding** — scales to 500 concurrent participants in one room
- 🎚️ **Simulcast** (3 layers) so thumbnail tiles cost little bandwidth
- 💬 **Text chat** + live participant list with role/mute/hand-raise status
- 🐳 **One-command Docker Compose** deployment + manual setup
- 📊 **`/health`** and **`/debug`** endpoints for monitoring

## Architecture

```
Browser ──HTTP (REST) + WebSocket signaling──▶ Node.js server (socket.io)
   │                                                    │
   │  WebRTC (SRTP/UDP)                                 │ auth, sessions, rooms,
   └──────────────▶ mediasoup SFU ◀─────────────────────┘ invites, active-speaker
                   (worker pool)                        observers, REST API
```

- **`server/`** — Node.js + TypeScript: REST API (admin/OTP/rooms), socket.io signaling, and the mediasoup SFU. JSON-file persistence (`data/`).
- **`client/`** — Vanilla TypeScript + Vite: `mediasoup-client`, host/guest flows, `/admin` dashboard.
- **`loadtest/`** — signaling + auth-flow load tests.
- **`docs/`** — architecture, auth, deployment, and the 500-user scaling guide.

## Quick start (Docker Compose)

```bash
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom

# 1. Configure
cp .env.example .env
#    edit .env → ANNOUNCED_IP=<your public IP>
#               → RESEND_API_KEY=re_...   (or set it later via /admin)

# 2. Open the media port range on your firewall (UDP + TCP)
#    default: 40000–49999 (see docs/deployment.md)

# 3. Start
docker compose up -d --build
```

Then:

1. Open **`http://<server-ip>/admin`** and complete the first-run setup (admin email + allowed domains).
2. On the main page, log in as a **Host** (OTP), create a room, and share the **invite code/link**.
3. Anyone with the code joins as a guest — they raise a hand, you approve, they speak.

## Configuration

All settings come from environment variables (see [.env.example](.env.example)):

| Variable | Default | Description |
|---|---|---|
| `ANNOUNCED_IP` | *(empty)* | Public IP/hostname advertised in ICE candidates — **required** behind NAT |
| `RESEND_API_KEY` | *(empty)* | Resend key for OTP emails (also settable via `/admin`) |
| `FROM_EMAIL` | `onboarding@resend.dev` | OTP sender address |
| `DATA_DIR` | `./data` | Where admin config/sessions/OTP/rooms persist |
| `MAX_PEERS_PER_ROOM` | `500` | Hard cap per room |
| `FORWARD_POLICY` | `active-speakers` | `active-speakers` (scales) or `all` (small rooms) |
| `ACTIVE_SPEAKER_VIDEO_COUNT` / `_AUDIO_COUNT` | `6` / `3` | Speakers forwarded to everyone |
| `RTC_MIN_PORT` / `RTC_MAX_PORT` | `40000` / `49999` | WebRTC media port range |

## Reaching 500 participants

500 in one room is **real** with OpenRoom, but it needs the right hardware and config. The full sizing math is in [docs/scaling-500.md](docs/scaling-500.md). Headlines:

- **Active-speaker forwarding** is what makes it possible — you never relay 500×499 streams.
- A single room lives on **one mediasoup worker**; for 500 people plan a **16–32 vCPU / 32–64 GB RAM / ~1 Gbps** box.
- Open the full `RTC_MIN_PORT…RTC_MAX_PORT` range (2 ports per participant) and set `ANNOUNCED_IP`.

## Documentation

- [Authentication & access control](docs/auth.md) — OTP, invite codes, hand-raise, `/admin`
- [Architecture](docs/architecture.md) — components, forwarding strategy, signaling protocol
- [Deployment](docs/deployment.md) — VPS setup, firewall, TLS, TURN, Resend, hardening
- [Scaling to 500](docs/scaling-500.md) — how active-speaker forwarding works + tuning
- [Capacity planning](docs/capacity-planning.md) — bandwidth/CPU/RAM tables
- [Load testing](docs/load-testing.md) — how to benchmark real media throughput

## License

MIT — see [LICENSE](LICENSE). Built on [mediasoup](https://mediasoup.org/) (ISC) and [socket.io](https://socket.io/) (MIT).

---

## Tiếng Việt

**OpenRoom** — nền tảng họp/lớp học trực tuyến **tự host, mã nguồn mở**, chịu được **500 người trong một phòng** — miễn phí, chạy trên VPS/máy chủ của chính bạn.

### Phân quyền

- **Host (giáo viên/doanh nghiệp)**: đăng nhập bằng **email doanh nghiệp** qua mã **OTP** (gửi qua Resend) → tạo phòng → nhận **mã mời**.
- **Khách (học viên)**: chỉ cần **mã mời** là vào được, mặc định **chỉ nghe/xem**. Muốn phát biểu phải **giơ tay** và được host **duyệt**.

### Cài đặt lần đầu

Sau khi deploy, mở **`/admin`** — lần đăng nhập đầu tiên là trang cấu hình: đặt email quản trị + domain doanh nghiệp được phép host (vd `cnsvn.com` hoặc `*`). Sau đó `/admin` trở thành bảng điều khiển quản trị.

### Chạy nhanh

```bash
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
cp .env.example .env   # ANNOUNCED_IP = IP public; RESEND_API_KEY = re_...
docker compose up -d --build
```

1. Mở `http://<IP>/admin` → cấu hình lần đầu.
2. Trang chính → tab **Host** → đăng nhập OTP → tạo phòng → chia sẻ **mã mời**.
3. Khách vào bằng mã mời, giơ tay xin phát biểu.

Chi tiết xem [docs/auth.md](docs/auth.md), [docs/architecture.md](docs/architecture.md), và hướng dẫn mở rộng 500 người [docs/scaling-500.md](docs/scaling-500.md).