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

See [Guest access · Quyền tham gia](invites.md) for expiry, revocation, rate limits and the optional waiting room. Admission is separate from permission to speak.

## Credentials and storage

Default OTP settings: six digits, five minutes, five attempts and a 30-second request cooldown per address. After OTP verification, the browser receives a host-only `__Host-openroom` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/`). No session secret is returned in JSON, read by browser scripts or sent in a join event. The server keeps OTP challenges and SHA-256 session digests only in memory. Restarting invalidates both. Logout does not depend on the JSON store being writable. The fixed lifetime is **12 hours** by default (`SESSION_TTL_HOURS`, set before issuing sessions). Signing in replaces this browser’s previous session across Home and Admin.

In `/home` or `/admin`, select the sign-out icon and choose **Sign out of this browser** or **Sign out of all devices**. The latter revokes every login for your email, including this one, not other accounts. Expiry and revocation disconnect affected hosts even during a break, release media and stop recording. Save recordings before signing out. Sign in again by OTP and reopen your room. Guests still use an invite and display name, without login.

**Proxy and CSRF:** serve the client, API and Socket.IO on one dedicated HTTPS origin. Preserve the external `Host` including any non-default port, `Origin`, cookies and Fetch Metadata; do not add permissive CORS. All non-GET API calls (including setup, login, logout and WebM uploads) require a matching `Origin` and `X-OpenRoom: 1`. Browsers set Origin automatically. Socket.IO checks Origin on upgrades and polling; same-origin polling GETs without Origin use `Sec-Fetch-Site`. HTTP origins are accepted only on loopback (`localhost`, `127.0.0.1`, `[::1]`); Secure remains mandatory. If a browser rejects Secure cookies on loopback HTTP, use local HTTPS. Do not share this hostname with unrelated services, even on other ports.

Protect the browser profile and the server data directory. The standalone local demo and CI explicitly set the compatibility flag `LOG_OTP=1` to return `debugCode` in the response, never the log. `DEBUG` alone does not enable it. See [security](../SECURITY.md).

## Upgrading an existing installation

1. Finish meetings, stop the single writer and make a tested, encrypted backup of `.env` and `data/` outside the checkout. Protect old logs, snapshots and any stale `openroom.json.tmp` as sensitive. Remove stale temp files after verifying your backup. Keep directories private (`0700`) and files owner-only (`0600`).
2. **Before first start**, provision fresh [mail credentials](deployment.md) in the server environment and optionally [Drive credentials](recording.md). Rotate legacy keys and revoke old Google grants. Never paste secrets into the wizard. Upgrade the client and server together; refresh old browser tabs. The new client removes legacy storage keys; old bearer sessions cannot be reused.
3. Startup atomically rewrites legacy `openroom.json` without login records or provider credentials. It preserves admin identity, domains, sender, folder ID, rooms, invites, history and recording metadata. It does not import old credentials or create a plaintext backup. Invalid JSON or a failed migration stops startup; fix permissions or restore a compatible backup rather than starting with an empty volume.
4. Sign in again, check delivery, reconnect OAuth if used and verify the export destination. To roll back, isolate and stop the service, restore the previous build with its matching protected backup and rotate secrets again. A restored old store may re-enable old sessions and discard newer data.

## Tiếng Việt: phiên đăng nhập

Sau khi xác thực OTP, quản trị viên và chủ phòng dùng chung một phiên trong trình duyệt. Cookie `__Host-openroom` có các thuộc tính `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`. Phiên hết hạn sau **12 giờ** kể từ khi đăng nhập theo mặc định (`SESSION_TTL_HOURS`). Máy chủ chỉ giữ OTP và mã băm của phiên trong bộ nhớ. Khi khởi động lại, mọi phiên và OTP đều hết hiệu lực. Đăng nhập lại thay thế phiên trước trong trình duyệt này. Khách vẫn vào bằng mã mời và tên hiển thị, không cần OTP.

Trên `/home` hoặc `/admin`, chọn biểu tượng đăng xuất rồi chọn **Đăng xuất khỏi trình duyệt này** hoặc **Đăng xuất khỏi mọi thiết bị**. Lựa chọn thứ hai thu hồi tất cả phiên của cùng địa chỉ email, kể cả phiên hiện tại. Khi phiên hết hạn hoặc bị thu hồi, chủ phòng bị ngắt kết nối ngay cả trong giờ nghỉ và việc ghi hình dừng lại. Hãy lưu bản ghi trước khi đăng xuất. Đăng nhập lại bằng OTP để trở về phòng.

Khi nâng cấp, sao lưu dữ liệu, cập nhật cả máy chủ và giao diện rồi tải lại các thẻ đang mở. Phiên cũ không còn hiệu lực; phòng, lịch sử và bản ghi được giữ lại. Quay lại bản cũ có thể kích hoạt lại phiên cũ chưa hết hạn. Dùng chung một nguồn HTTPS cho web, API và Socket.IO. Proxy phải chuyển đúng `Host` (kèm cổng), `Origin` và cookie. Yêu cầu ghi cần `Origin` khớp và `X-OpenRoom: 1`. Nếu trình duyệt chặn cookie `Secure` trên HTTP cục bộ, hãy dùng HTTPS.

## REST API

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/admin/status` | — | Is admin configured? (drives `/admin` first-run) |
| `POST /api/admin/setup` | — (once) | First-run admin setup |
| `POST /api/auth/request-otp` | — | Email a 6-digit code (domain-checked) |
| `POST /api/auth/verify-otp` | — | Set session cookie |
| `GET /api/auth/me` | Cookie | Who am I |
| `POST /api/auth/logout` | Cookie | Revoke this session |
| `POST /api/auth/logout-all` | Cookie | Revoke all sessions for the current email |
| `POST /api/rooms` | Cookie | Create a room → invite code |
| `GET /api/rooms` | Cookie | List my rooms (admin: all) |
| `DELETE /api/rooms/:id` | Cookie | Close a room (owner or admin) |
| `POST /api/rooms/:id/access` | Cookie | Revoke or replace the current invite (owner or admin) |
| `GET /api/invites/:code` | — | Validate an invite code |

## socket.io signaling additions

| Event | Direction | Purpose |
|---|---|---|
| `join` `{ role, displayName, roomId?, inviteCode? }` | C→S | host uses handshake cookie + roomId; guest uses inviteCode |
| `session:ended` | S→C | Host login expired or revoked; server disconnects |
| `raise-hand` | C→S | guest requests to speak |
| `hand-raised` `{ peerId, displayName }` | S→C (hosts) | a guest asked to speak |
| `lower-hand` `{ peerId? }` | C→S | guest withdraws the request; a host passes `peerId` to dismiss someone's |
| `hand-lowered` | S→C (guest) | a host dismissed the guest's request |
| `approve-speak` `{ peerId }` | C→S (host) | grant a guest `canSpeak` |
| `speak-approved` | S→C (guest) | the guest may now produce media |
| `revoke-speak` `{ peerId }` | C→S (host) | revoke + close the guest's producers |
| `speak-revoked` | S→C (guest) | guest is muted again |
