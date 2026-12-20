# Authentication and access control

## First setup

Before exposing a new instance, complete `/admin` over a private connection. The first valid setup request does not require a previous login. Choose a single admin address and a list of domains whose members may create rooms. `example.org` includes its subdomains. `*` admits every domain. The admin address is allowed independently of that list.

For an internet deployment, configure a verified sender and an API key for [Resend](https://resend.com). The environment key takes precedence over a stored key. See [deployment](deployment.md) and [first meeting](getting-started.md). Never expose the local demo or enable debug OTP for a shared instance.

## Roles

| Role | How to join | Permissions |
| --- | --- | --- |
| Admin | Email OTP | Manage configuration, rooms, history and recordings. Can host any room. |
| Host | Allowed email and OTP | Create rooms and host their own rooms. Can grant or revoke publishing and take breaks. |
| Guest | Invite and display name | Listen, watch, chat and request the floor. Publishing needs a grant. |

A host may approve an existing hand or grant permission from the list. Approval never opens a microphone or camera. The guest chooses which device to start. Revocation closes guest producers. A new guest connection requires a new grant. A room invite is not proof of identity; share it as a private access link.

See [Guest access · Quyền tham gia](invites.md) for expiry, revocation, rate limits and the optional waiting room. Admission is separate from permission to speak.

## Credentials and storage

Default OTP settings: six digits, five minutes, five attempts and a 30-second request cooldown per address. Login sessions default to seven days. The browser stores the bearer token in local storage. Protect the browser profile and the server data directory. With `LOG_OTP=1` or `DEBUG=1` codes can appear both in logs and API responses. See [security](../SECURITY.md).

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
| `POST /api/rooms/:id/access` | Bearer | Revoke or replace the current invite (owner or admin) |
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
