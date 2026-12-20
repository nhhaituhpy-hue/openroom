# Authentication and access control

## First setup

Before exposing a new instance, complete `/admin` over a private connection. The first valid setup request does not require a previous login. Choose a single admin address and a list of domains whose members may create rooms. `example.org` includes its subdomains. `*` admits every domain. The admin address is allowed independently of that list.

For an internet deployment, configure a verified sender and your SMTP server. Resend is used only when `SMTP_HOST` is unset. Setup and config reject provider credential fields. See [deployment](deployment.md) and [first meeting](getting-started.md). Never expose the local demo or enable debug OTP for a shared instance.

## Roles

| Role | How to join | Permissions |
| --- | --- | --- |
| Admin | Email OTP | Manage configuration, rooms, history and recordings. Can host any room. |
| Host | Allowed email and OTP | Create rooms and host their own rooms. Can grant or revoke publishing and take breaks. |
| Guest | Invite and display name | Listen, watch, chat and request the floor. Publishing needs a grant. |

A host may approve an existing hand or grant permission from the list. Approval never opens a microphone or camera. The guest chooses which device to start. Revocation closes guest producers. A new guest connection requires a new grant. A room invite is not proof of identity; share it as a private access link.

## Credentials and storage

Default OTP settings: six digits, five minutes, five attempts and a 30-second request cooldown per address. Login sessions default to seven days. The browser stores the bearer token in local storage. Protect the browser profile and the server data directory. The server keeps challenges and SHA-256 session identifiers only in process memory. Restarting invalidates both. The standalone local demo and CI explicitly set the compatibility flag `LOG_OTP=1` to return `debugCode` in the response, never the log. `DEBUG` alone does not enable it. See [security](../SECURITY.md).

## Upgrading an existing installation

1. Finish meetings, stop the single writer and make a tested, encrypted backup of `.env` and `data/` outside the checkout. Protect old logs, snapshots and any stale `openroom.json.tmp` as sensitive. Remove stale temp files after verifying your backup. Keep directories private (`0700`) and files owner-only (`0600`).
2. **Before first start**, provision fresh [mail credentials](deployment.md) in the server environment and optionally [Drive credentials](recording.md). Rotate legacy keys and revoke old Google grants. Never paste secrets into the wizard. Upgrade the client and server together; refresh old browser tabs.
3. Startup atomically rewrites legacy `openroom.json` without login records or provider credentials. It preserves admin identity, domains, sender, folder ID, rooms, invites, history and recording metadata. It does not import old credentials or create a plaintext backup. Invalid JSON or a failed migration stops startup; fix permissions or restore a compatible backup rather than starting with an empty volume.
4. Sign in again, check delivery, reconnect OAuth if used and verify the export destination. To roll back, isolate and stop the service, restore the previous build with its matching protected backup and rotate secrets again. A restored old store may re-enable old sessions and discard newer data.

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
