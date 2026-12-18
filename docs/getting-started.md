# Getting started — from deploy to your first meeting

This guide walks you through every step, in order, after you deploy OpenRoom.
It covers the **first-run setup**, **configuring Resend** (so OTP codes and
meeting invitations actually arrive by email), **hosting a room**, and
**inviting people**.

The `/admin` page now runs a 4-step wizard that mirrors the steps below — this
document is the same walkthrough with the details spelled out.

---

## Step 0 — Before you start

You need:

- A **VPS** with a public IPv4 (any provider — DigitalOcean, Vultr, Hetzner…).
  A 2 vCPU / 4 GB box is enough to get started (see
  [capacity-planning.md](capacity-planning.md) for sizing).
- A **domain** pointing at the VPS (recommended — browsers block camera/mic on
  plain `http://ip`, so you'll want HTTPS; see [deployment.md](deployment.md)).
- 10 minutes.

---

## Step 1 — Deploy

```bash
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
cp .env.example .env
```

Edit `.env` and set **at least**:

| Key | Value |
|---|---|
| `ANNOUNCED_IP` | Your VPS **public IP** (or domain) — required or media won't flow |
| `HTTP_PORT` | `80` (or `8080` if you already run something on 80) |

Then open the media port range on your firewall (each participant uses 2 ports):

```bash
ufw allow 80/tcp
ufw allow 40000:49999/udp
ufw allow 40000:49999/tcp
```

Start it:

```bash
docker compose up -d --build
```

---

## Step 2 — First-run setup (`/admin` wizard)

Open **`http://<your-server>/admin`**. This is the one-time setup — the first
login **is** this page. It has 4 steps:

### Step 2.1 — Welcome
Read, then **Continue**.

### Step 2.2 — Admin account
- **Admin email** — the account that logs into `/admin` (e.g. `admin@cnsvn.com`).
- **Business domains** — comma-separated list of email domains allowed to
  **host (create) rooms**. E.g. `cnsvn.com`, or `*` to allow any domain.
  Subdomains match automatically (`mail.cnsvn.com` matches `cnsvn.com`).

Only emails on these domains can log in as a host. Everyone else joins as a
guest with just an invite code.

### Step 2.3 — Email delivery (Resend)
This is the step that makes **OTP codes and meeting invitations** actually
reach people's inboxes. Full details in [Step 3](#step-3--set-up-resend).

- **Resend API key** — paste the `re_...` key from Resend.
- **From email** — who the mail appears to come from (see below).

> You can leave the key empty and set `RESEND_API_KEY` in `.env` later, but
> OTP login and email invitations **will not work** until it's configured.

### Step 2.4 — Finish
Click **Save & finish**. From now on `/admin` is the admin dashboard (login
with the admin email → OTP).

---

## Step 3 — Set up Resend

Resend is the free email service OpenRoom uses for two things:
1. **OTP codes** — hosts/admin log in with a 6-digit code emailed to them.
2. **Meeting invitations** — hosts email the invite link to participants.

It takes ~5 minutes and the free tier is plenty.

### 3.1 Create an account
1. Go to **https://resend.com**.
2. Click **Sign up** (Google, GitHub or email all work).
3. Confirm your email if asked.

### 3.2 Create an API key
1. In the dashboard, open **API Keys** (left sidebar).
2. Click **Create API Key**.
3. Give it a name (e.g. `openroom`), leave **permission** as *Sending access*.
4. Click **Add**.
5. **Copy** the key — it starts with `re_`. It's shown only once.
6. Paste it into the OpenRoom wizard (Step 2.3 above), or into `.env`:

   ```
   RESEND_API_KEY=re_xxxxxxxxxxxxxxxxxxxxxxxx
   ```

### 3.3 Sender address ("From email")
- **Out of the box**, Resend lets you send from `onboarding@resend.dev` — good
  enough to test immediately. In the wizard, leave **From email** empty to use
  this default.
- **For production**, add your own domain so mail comes from
  `noreply@cnsvn.com`:
  1. In Resend, open **Domains** → **Add Domain** → enter your domain.
  2. Copy the DNS records Resend shows (SPF + DKIM).
  3. Add them at your DNS provider (Cloudflare, GoDaddy, …).
  4. Wait for Resend to show **Verified** (usually a few minutes).
  5. In OpenRoom's wizard set **From email** to e.g. `OpenRoom <noreply@cnsvn.com>`.

### 3.4 Free tier limits
- **100 emails/day, 3,000/month** — comfortably covers OTP logins and
  invitations for a small-to-medium deployment.
- If you outgrow it, the paid plan starts at $20/month (50k emails).

### 3.5 Test it
On the main page, switch to **Host**, enter an allowed-domain email, and click
**Send OTP**. If the code arrives, email is working. If not, check:
- The key is pasted correctly (`re_...`, no trailing spaces).
- The From address is a verified sender (your domain, or `onboarding@resend.dev`).
- The server log (`docker compose logs -f server`) shows the Resend error.

---

## Step 4 — Host a meeting / class

1. Open **`http://<your-server>/`**.
2. Switch to the **Host** tab.
3. Enter a business email (matching an allowed domain) → **Send OTP**.
4. Enter the 6-digit code from your inbox → **Verify**.
5. Click **Create a new room**.

You now have:

- An **invite code** (e.g. `U2UXCB5X`).
- An **invite link** (`http://<server>/?invite=U2UXCB5X`).
- An **Email invitations** box — paste emails (comma-separated) and click
  **Send invites** to email the link to everyone at once. Each recipient gets
  the room name, the link, the invite code, and a hint that they should raise a
  hand to speak.

Click **Join room now** to enter as the host. As host you can:
- speak immediately,
- see who raised a hand and **approve** (or **mute**) each guest.

---

## Step 5 — Guest joins (học viên)

1. Open the invite link, or type the code on the main page (**Join with invite code**).
2. Enter a name → **Join room**.
3. They land **listen-only** (watch + hear). To speak they click
   **✋ Raise hand**, the host approves, and their mic/camera turn on.

No account, no login — just the code.

---

## Step 6 — Inviting many people (thông báo họp/học)

Two ways to notify participants:

1. **Email invitations** (recommended) — in the host screen after creating a
   room, type `student1@..., student2@...` and **Send invites**. Each gets a
   branded email with the join button + invite code.
2. **Share the link/code** — copy the invite link into Zalo, Messenger, Teams,
   or your LMS. Anyone with the link joins.

> The invite code is permanent until you **close the room** (from `/admin` or
> the host's dashboard). Closing a room disconnects everyone and invalidates
> the code.

---

## Step 7 — Admin dashboard

Log into `/admin` any time (admin email → OTP) to:

- See and **close** every room.
- Review your config (domains, From email, Resend status).
- Copy invite links.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Join works, no video/audio | `ANNOUNCED_IP` wrong, or RTC ports blocked | Set `ANNOUNCED_IP` to public IP; open `40000–49999/udp+tcp` |
| OTP never arrives | Resend key missing/wrong, or From not verified | Re-check key; verify domain; see server logs |
| "Invite" email never arrives | Same as above, or >100 recipients | Check Resend config; batch recipients |
| Camera prompt never appears | Served over HTTP, not HTTPS | Put a domain + TLS in front (deployment.md §4) |
| Guest can't speak | Expected — they're listen-only | Guest raises hand; host approves |

Full deployment details (TLS, TURN, hardening): [deployment.md](deployment.md).
Access model internals: [auth.md](auth.md).