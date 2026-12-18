# OpenRoom

<p align="center"><img src="https://raw.githubusercontent.com/nhhaituhpy-hue/openroom/main/assets/limit-by-yourself.svg" alt="Limit by yourself" height="48"></p>

**Limit by yourself.** Self-hosted video meetings on your own server — free, open source, no vendor-imposed limits.

OpenRoom is a WebRTC Selective Forwarding Unit (SFU) built on [mediasoup](https://mediasoup.org/). Deploy it on your VPS or bare-metal box and run your own meeting rooms: business **OTP login** for hosts, **invite codes** for guests, and a **raise-hand → approve** flow for who may speak. No time limit, no participant cap, no per-seat fee — and no data leaving your infrastructure.

> 🇻🇳 [Tài liệu tiếng Việt](#tiếng-việt) ở cuối trang.

---

## How access works

| Role | How they get in | Can speak |
|---|---|---|
| **Host** (giáo viên, doanh nghiệp) | Business email → 6-digit **OTP** (via Resend) | ✅ immediately |
| **Guest** (học viên, khách) | **Invite code** only — no account | ❌ listen-only, until they **raise a hand** and the host approves |

The **first** time you deploy, there is no admin yet: open **`/admin`**, set the admin email and the business domain(s) allowed to host rooms (e.g. `cnsvn.com`, or `*`). From then on `/admin` is the admin dashboard. See [docs/auth.md](docs/auth.md) for the full model.

## No vendor limits

"Free" team platforms aren't free — they're capped. You hit their ceiling at ~100 people and 40–60 minutes, then the meter starts.

| | Free team plans | OpenRoom (self-hosted) |
|---|---|---|
| Meeting time | 40–60 min | **You decide** |
| Participants | capped ~100 | **Your hardware decides** |
| Cost | "free" → paid seats | **One fixed VPS cost** |
| Data | vendor cloud | **Your server** |
| Branding & control | theirs | **Yours** |

OpenRoom has no such ceilings. The only limit is the one you set — **limit by yourself**.

Under the hood, *active-speaker forwarding* makes large rooms cheap: the SFU never meshes everyone to everyone (O(N²)). It forwards only the loudest N speakers (3 audio, 6 video by default) plus any screen share — the same technique Zoom/Jitsi use. So how far you scale is a question of *your* hardware, not a vendor's paywall.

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

## How far does your hardware go?

There's no hard ceiling in the software — `MAX_PEERS_PER_ROOM` defaults to 500 and is yours to change. The real limits are your CPU, RAM and (mostly) **egress bandwidth**. The full sizing math is in [docs/scaling-500.md](docs/scaling-500.md):

- A small class (≤50 people) runs fine on a **4 vCPU / 8 GB** VPS.
- 500 people in one room needs real iron: **16–32 vCPU / 32–64 GB RAM / ~1 Gbps** — the same bandwidth any platform pays, just on your box.
- Open the full `RTC_MIN_PORT…RTC_MAX_PORT` range (2 ports per participant) and set `ANNOUNCED_IP`.

## Documentation

- [Getting started](docs/getting-started.md) — step-by-step: deploy → admin setup → Resend → host → invite
- [Recording, analytics & cloud storage](docs/recording.md) — session tracking, recording, Google Drive export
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

**OpenRoom** — phòng họp/lớp học trực tuyến **tự host, mã nguồn mở**. **Giới hạn — do bạn đặt.**

Nền tảng "miễn phí" thực chất đều có trần: ~100 người, 40–60 phút rồi trả phí. OpenRoom **không có trần nào**: thời gian do bạn, số người do **phần cứng của bạn**, chi phí là **một VPS cố định**, dữ liệu nằm trên **máy chủ của bạn**.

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

Chi tiết xem [docs/auth.md](docs/auth.md) và [docs/architecture.md](docs/architecture.md). Khả năng mở rộng theo phần cứng của bạn: [docs/scaling-500.md](docs/scaling-500.md).
