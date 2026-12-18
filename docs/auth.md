# Authentication & access control

OpenRoom has a two-tier access model built in:

- **Hosts** (doanh nghiệp) authenticate with their business email via a
  **one-time code (OTP)** sent through [Resend](https://resend.com), and can
  create meeting/classroom rooms. Each room has an **invite code**.
- **Guests** (học viên, khách mời) join with just the invite code — no account.
  They join **listen-only** and must **raise a hand** and be approved before
  they can unmute or share video.

The first time you deploy, there is **no admin yet** — the very first login
happens at **`/admin`**, where you configure the admin email and the business
email domain(s) allowed to host rooms.

## First run: `/admin` setup

1. Deploy OpenRoom (see [deployment.md](deployment.md)).
2. Open `http://your-server/admin`.
3. Fill in:
   - **Admin email** — e.g. `admin@cnsvn.com`.
   - **Allowed domains** — comma-separated, e.g. `cnsvn.com`, or `*` for any
     domain. Subdomains are matched automatically (`mail.cnsvn.com` matches
     `cnsvn.com`; a leading `*.` is also accepted).
   - **Resend API key** (optional if `RESEND_API_KEY` is already set in `.env`).
   - **From email** (optional; Resend's free tier allows `onboarding@resend.dev`
     until you verify your own domain).
4. Save. From now on `/admin` is a login (OTP to the admin email) leading to a
   dashboard where you can view and close rooms.

## Host flow (create a room)

1. On the main page, switch to the **Host** tab.
2. Enter a business email (must match an allowed domain), request an OTP, and
   verify it.
3. Click **"Tạo phòng học mới"** — you get an **invite code** and a shareable
   link.
4. Join the room as host (can speak immediately, approve guests, revoke mics).

## Guest flow (join a room)

1. Open the invite link (`/?invite=CODE`) or type the code on the main page.
2. Enter your name and join. You land **listen-only**: no mic/camera.
3. Click **"✋ Xin phát biểu"** to request to speak.
4. The host sees a "chờ duyệt" badge, approves, and your mic/camera turn on.
5. The host can **"Thu mic"** at any time to mute you again.

## Roles in a room

| Role | Speak immediately | Create rooms | Approve guests | Revoke mics |
|---|---|---|---|---|
| host | ✅ | ✅ (their own) | ✅ | ✅ |
| guest | ❌ (until approved) | ❌ | ❌ | ❌ |
| admin | ✅ | ✅ (all) | ✅ | ✅ |

An admin session joins rooms as a host (same in-room privileges). A guest who
is approved to speak (`canSpeak=true`) participates in active-speaker
forwarding like a host; a listen-only guest simply has no producers, so they
are never forwarded.

## OTP via Resend (free tier)

- Sign up at [resend.com](https://resend.com) and create an API key.
- The **free tier** (100 emails/day, 3000/month) is plenty for OTP.
- Until you verify your own domain, send from `onboarding@resend.dev`; after
  verification, set `FROM_EMAIL` to e.g. `noreply@cnsvn.com`.
- OTP codes are 6 digits, expire in 5 minutes, allow 5 attempts, and are
  rate-limited (1 per 30 s per email). They are single-use.

## Security notes

- Sessions are opaque random tokens (256-bit) with a 7-day TTL, stored server-
  side in the JSON data store. Tokens are kept in the browser's `localStorage`.
- The admin config, sessions, OTP codes and room records live in a JSON file
  (`data/openroom.json`, atomic writes). Mount it as a volume (docker-compose
  does). Keep it readable only by the server user — it may contain the Resend
  API key if you set it via `/admin`.
- `LOG_OTP=1` (or `DEBUG=1`) prints OTP codes to the server console — useful
  for local testing, **never** in production.
- Guests are enforced server-side: the SFU refuses `produce` from a guest
  without `canSpeak`, so a malicious client cannot bypass the hand-raise flow.

## REST API

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/admin/status` | — | Is admin configured? (drives `/admin` first-run) |
| `POST /api/admin/setup` | — (once) | First-run admin setup |
| `POST /api/auth/request-otp` | — | Email a 6-digit code (domain-checked) |
| `POST /api/auth/verify-otp` | — | Exchange code for a session token |
| `GET /api/auth/me` | Bearer | Who am I |
| `POST /api/auth/logout` | Bearer | Revoke session |
| `POST /api/rooms` | Bearer | Create a room → invite code |
| `GET /api/rooms` | Bearer | List my rooms (admin: all) |
| `DELETE /api/rooms/:id` | Bearer | Close a room (owner or admin) |
| `GET /api/invites/:code` | — | Validate an invite code |

## socket.io signaling additions

| Event | Direction | Purpose |
|---|---|---|
| `join` `{ role, token?, roomId?, inviteCode? }` | C→S | host joins with token+roomId; guest with inviteCode |
| `raise-hand` | C→S | guest requests to speak |
| `hand-raised` `{ peerId, displayName }` | S→C (hosts) | a guest asked to speak |
| `lower-hand` `{ peerId? }` | C→S | guest withdraws the request; a host passes `peerId` to dismiss someone's |
| `hand-lowered` | S→C (guest) | a host dismissed the guest's request |
| `approve-speak` `{ peerId }` | C→S (host) | grant a guest `canSpeak` |
| `speak-approved` | S→C (guest) | the guest may now produce media |
| `revoke-speak` `{ peerId }` | C→S (host) | revoke + close the guest's producers |
| `speak-revoked` | S→C (guest) | guest is muted again |