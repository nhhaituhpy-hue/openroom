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

## Optional organization sign-in (OIDC)

Finish private setup first. OTP and guest access stay available; this is **not** an SSO-only policy. Use one trusted tenant that controls verified, non-recycled email addresses and group membership. OpenRoom still identifies room owners by normalized email, not by the provider subject.

1. Register a confidential web client with the exact redirect URI `https://room.example.org/api/auth/oidc/callback` (replace the origin). Require HTTPS discovery, code flow with query response, PKCE S256, `client_secret_basic`, and RS256 signatures via JWKS. Request `openid email groups`; configure the provider to put `email`, boolean `email_verified` and a `groups` string array in the signed ID token. Use the client ID as the sole audience.
2. Set the server variables below, inject `OIDC_CLIENT_SECRET` separately through the server environment, then recreate the server. Never put credentials in client/Vite settings, source, or the JSON store.

```ini
OIDC_ENABLED=1
OIDC_ORIGIN=https://room.example.org
OIDC_ISSUER=https://id.example.org/tenant
OIDC_CLIENT_ID=openroom
OIDC_ADMIN_GROUP=room-admins
OIDC_HOST_GROUP=room-hosts
```

3. Use **Sign in with your organization** on the Host tab or `/admin`. Only the configured admin email **and** exact admin group grant admin access. Other users require both an allowed domain and exact host group. Groups are case-sensitive and must be distinct. A host group never grants the admin address access. Failed login returns to the Host tab; check provider settings and system time, or use OTP.

The start endpoint `/api/auth/oidc/start` binds a five-minute, single-use transaction to the browser. The callback exchanges only the authorization code server-side and redirects to `/admin` or `/home`. Disable query logging at every upstream proxy and rate-limit these routes. Serve UI, API and WebSocket on the same HTTPS origin; preserve Origin and Fetch Metadata headers. Organization sessions use a Secure HttpOnly cookie, not a bearer in web storage. They are process-local, last up to one hour (or `SESSION_TTL_HOURS` if shorter), and end on restart. Group changes take effect at next login. Logout revokes the local session, not the provider session or an already joined meeting. Unset `OIDC_ENABLED` and restart to disable. No store migration.

### Đăng nhập qua tổ chức (OIDC)

Hoàn tất thiết lập riêng tại `/admin` trước. OTP và khách dùng mã mời vẫn hoạt động. Chỉ tin cậy nhà cung cấp kiểm soát nhóm và email đã xác minh, không cấp lại địa chỉ cũ vì OpenRoom xác định chủ phòng theo email. Đăng ký ứng dụng web bảo mật với URL trả về chính xác `OIDC_ORIGIN/api/auth/oidc/callback`. Dùng HTTPS, luồng mã với PKCE S256, `client_secret_basic`, RS256 và JWKS. Yêu cầu `openid email groups`; ID token phải chứa `email`, `email_verified: true`, mảng chuỗi `groups` và một đối tượng nhận duy nhất là mã ứng dụng.

Cấu hình các biến trên và cấp riêng `OIDC_CLIENT_SECRET` qua môi trường máy chủ, sau đó tạo lại máy chủ. Chọn **Đăng nhập qua tổ chức** ở thẻ Host hoặc `/admin`. Quản trị viên phải khớp cả email quản trị và nhóm quản trị. Người khác phải thuộc nhóm host và dùng tên miền được phép. Tên nhóm phân biệt hoa thường. Nếu gặp lỗi, kiểm tra cấu hình, đồng hồ máy chủ hoặc dùng OTP.

Dùng cùng nguồn HTTPS cho web, API và WebSocket. Tắt ghi chuỗi truy vấn và giới hạn tần suất tại proxy. Phiên dùng cookie HttpOnly bảo mật, hết hạn sau tối đa một giờ hoặc khi khởi động lại. Thay đổi nhóm có hiệu lực khi đăng nhập lại. Đăng xuất không kết thúc phiên ở nhà cung cấp hoặc cuộc họp đang tham gia. Bỏ `OIDC_ENABLED` rồi khởi động lại để tắt.

## Credentials and storage

Default OTP settings: six digits, five minutes, five attempts and a 30-second request cooldown per address. OTP sessions default to seven days. The browser stores the OTP session bearer token in local storage. Protect the browser profile and the server data directory. With `LOG_OTP=1` or `DEBUG=1` codes can appear both in logs and API responses. See [security](../SECURITY.md).

## REST API

For organization sessions, same-origin browser requests use the cookie and `X-OpenRoom-Session: 1` in place of Bearer below. Host socket joins use the same cookie and matching Origin instead of a token.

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
