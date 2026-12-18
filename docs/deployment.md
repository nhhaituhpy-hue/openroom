# Deployment

A complete guide to putting OpenRoom on a VPS so real users can join.

> New here? Start with [getting-started.md](getting-started.md) — the
> step-by-step walkthrough from deploy to your first meeting (including the
> Resend setup for OTP and invitations).

## 1. Sizing

See [capacity-planning.md](capacity-planning.md) for the full tables. For a typical small-to-medium deployment (≤ 50 concurrent), a **4 vCPU / 8 GB** VPS is plenty. For the 500-participant target, read [scaling-500.md](scaling-500.md).

## 2. Install

```bash
# Docker (recommended)
curl -fsSL https://get.docker.com | sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
cp .env.example .env
```

Edit `.env`:

| Key | Required | Notes |
|---|---|---|
| `ANNOUNCED_IP` | **yes** (behind NAT) | Your VPS public IP. Without it, ICE candidates advertise the private interface IP and remote users get no media. |
| `RTC_MIN_PORT` / `RTC_MAX_PORT` | yes | Media port range. Default `40000–49999`. |
| `ROOM_PASSWORD` | optional | Lock every room behind one password. |
| `HTTP_PORT` | optional | Web client port (default 80). |

```bash
docker compose up -d --build
```

### First run: configure `/admin`

Before anyone can host a room, the **first** login is the admin setup at
`http://your-server/admin` — set the admin email and the business email
domain(s) allowed to host (and, optionally, a Resend API key). From then on
`/admin` is the admin dashboard. Full model in [auth.md](auth.md).

## 3. Firewall

OpenRoom needs **three** things reachable:

| Port | Protocol | Purpose |
|---|---|---|
| `HTTP_PORT` (80/443) | TCP | Web client + signaling |
| `RTC_MIN…RTC_MAX` | **UDP** | WebRTC media (SRTP) |
| `RTC_MIN…RTC_MAX` | TCP | WebRTC media fallback (behind strict NAT/firewalls) |

`ufw` example:

```bash
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 40000:49999/udp
ufw allow 40000:49999/tcp
```

> Each participant needs **2 ports** (UDP + TCP) in the RTC range. For 500 people, open the full `40000–49999` range.

## 4. TLS (HTTPS)

Browsers block camera/mic on insecure origins, so **HTTPS is effectively required**. Terminate TLS at a reverse proxy in front of the client container.

```bash
sudo apt install -y certbot nginx
# point a DNS A record (e.g. meet.example.com) at your VPS first
sudo certbot certonly --nginx -d meet.example.com
```

Then an nginx site that proxies 443 → the client container's port 80:

```nginx
server {
    listen 443 ssl;
    server_name meet.example.com;
    ssl_certificate     /etc/letsencrypt/live/meet.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/meet.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;   # client container's HTTP_PORT
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
    # WebSocket signaling
    location /socket.io/ {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
```

> WebRTC media (the RTC port range) does **not** go through nginx — it flows directly browser ↔ mediasoup.

## 5. TURN (optional but recommended)

WebRTC needs a TURN relay for participants on symmetric NATs or corporate networks where UDP is blocked. Deploy [coturn](https://github.com/coturn/coturn) on the same box:

```bash
sudo apt install -y coturn
# /etc/turnserver.conf:
#   listening-port=3478
#   realm=meet.example.com
#   user=turnuser:turnpassword
#   lt-cred-mech
#   use-auth-secret
```

Then set `TURN_SERVERS` in the client build (see below) so `mediasoup-client` falls back to TURN when host candidates fail.

## 6. Access control

OpenRoom ships with a built-in access model (see [auth.md](auth.md)):

- **Hosts** log in with a business email (allowed domain) via a 6-digit OTP
  sent through [Resend](https://resend.com) and create rooms with **invite codes**.
- **Guests** join with just the invite code, listen-only, and must raise a hand
  and be approved before speaking.
- The **admin** (`/admin`) configures the allowed domains on first run and can
  view/close all rooms.

To further harden:

- **Rate-limit** `/socket.io` and `/api/` at nginx (`limit_req_zone`) to blunt
  join/OTP floods (see [load-testing.md](load-testing.md) on burst behavior).
- Run `docker compose` behind `ufw`; do **not** expose the server's internal
  `3000` port publicly — only the client's 80/443.
- Keep `data/openroom.json` readable only by the server user (it holds the
  Resend key if you configured it via `/admin`).

## 7. Customizing the client

Client config is build-time via Vite env vars (see `client/src/main.ts`):

```bash
cd client
VITE_SIGNALING_URL=https://meet.example.com npm run build
```

- `VITE_SIGNALING_URL` — explicit signaling origin (empty = same origin, the default).
- To add TURN servers, pass `iceServers` in `device.createSendTransport`/`createRecvTransport` in `client/src/main.ts`.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Join works but no video/audio | `ANNOUNCED_IP` wrong, or RTC ports blocked | Set `ANNOUNCED_IP` to public IP; open RTC range in firewall |
| Some users can't connect | Symmetric NAT / UDP blocked | Add TURN server |
| `GET /debug` shows `dtls: new` | recv transport never connected | Check client/signaling; inspect server logs with `MEDIA_LOG_LEVEL=debug` |
| Camera prompt never appears | Serving over HTTP, not HTTPS | Terminate TLS (section 4) |