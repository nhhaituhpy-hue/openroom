# Authentication and access control

## First setup

Use the [five-minute guide](install.md) on one trusted machine. Set up immediately. For additional protection, restrict access to the entire site and API until the administrator signs in. The first valid claim wins: the email is an identifier, not proof of inbox control. Setup closes after 15 minutes by default, does not renew on restart, and cannot replace an existing administrator account. See [window and lock controls](deployment.md#setup-window).

On a new server, `/` leads to `/admin`. A name, email and unique password (15–128 characters) create the administrator account and start a session. Use a password manager and an address you control. Mail is optional; skip step 2 or open [mail settings](deployment.md#optional-email-after-sign-in). Only an authenticated administrator may configure a provider, send a test or turn off mail. Don't disable access to your only login method.

Choose host domains **after** setup. If no individual accounts exist, leave the list empty for administrator-only hosting. [Department accounts](departments.md) can sign in with their own password independently of domain access. Managed-only mode restricts hosting to explicitly enabled accounts and the administrator. `example.org` includes its subdomains. `*` admits every domain. The admin address is allowed independently of that list. Guests don't need a mailbox. Never expose the local development demo or enable debug OTP on a shared instance.

## Roles

| Role | How to join | Permissions |
| --- | --- | --- |
| Administrator | Email and password; OTP or OIDC if configured | Manage configuration, rooms, history and recordings. Can host any room. |
| Host | Allowed email and OTP or configured OIDC | Create rooms and host their own rooms. Can grant or revoke publishing and take breaks. |
| Department account | Single-use activation, then email and password | Host personal rooms and, for managers, ordinary rooms of their department. Never grants system administration. |
| Guest | Invite and display name | Listen, watch, chat and request the floor. Publishing needs a grant. |

A host may approve an existing hand or grant permission from the list. Approval never opens a microphone or camera. The guest chooses which device to start. Revocation closes guest producers. A new guest connection requires a new grant. A room invite is not proof of identity; share it as a private access link.

See [Guest access · Quyền tham gia](invites.md) for expiry, revocation, rate limits and the optional waiting room. Admission is separate from permission to speak.

## Optional organization sign-in (OIDC)

Finish private setup first. Configured OTP, administrator password and guest access stay available; this is **not** an SSO-only policy. Use one trusted tenant that controls verified, non-recycled email addresses and group membership. OpenRoom still identifies room owners by normalized email, not by the provider subject.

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

3. Use **Sign in with your organization** on the Host tab or `/admin`. Only the configured admin email **and** exact admin group grant admin access. Other users must satisfy the host access policy and the exact host group. Groups are case-sensitive and must be distinct. A host group never grants the admin address access. Failed login returns to the Host tab; check provider settings and system time, or use OTP.

The start endpoint `/api/auth/oidc/start` binds a five-minute, single-use transaction to the browser. The callback exchanges only the authorization code server-side and redirects to `/admin` or `/home`. Disable query logging at every upstream proxy and rate-limit these routes. Serve UI, API and WebSocket on the same HTTPS origin; preserve Origin and Fetch Metadata headers. Password, OTP and OIDC share the `__Host-openroom` cookie, session store and logout controls. Organization sessions last at most one hour (or `SESSION_TTL_HOURS` if shorter); a server restart invalidates all sessions. Signing out of all devices revokes all logins for this email and disconnects their host sockets, not the provider session. Group changes apply at next login. Unset `OIDC_ENABLED` and restart to disable new organization logins. No store migration.

### Đăng nhập qua tổ chức (OIDC)

Hoàn tất thiết lập riêng tại `/admin` trước. Quản trị viên vẫn dùng được mật khẩu, khách vẫn dùng được mã mời. Chỉ tin cậy nhà cung cấp kiểm soát nhóm và email đã xác minh, không cấp lại địa chỉ cũ vì OpenRoom xác định chủ phòng theo email. Đăng ký ứng dụng web bảo mật với URL trả về chính xác `OIDC_ORIGIN/api/auth/oidc/callback`. Dùng HTTPS, luồng mã với PKCE S256, `client_secret_basic`, RS256 và JWKS. Yêu cầu `openid email groups`; ID token phải chứa `email`, `email_verified: true`, mảng chuỗi `groups` và một đối tượng nhận duy nhất là mã ứng dụng.

Cấu hình các biến trên và cấp riêng `OIDC_CLIENT_SECRET` qua môi trường máy chủ, sau đó tạo lại máy chủ. Chọn **Đăng nhập qua tổ chức** ở thẻ Host hoặc `/admin`. Quản trị viên phải khớp cả email quản trị và nhóm quản trị. Người khác phải thuộc nhóm host và dùng tên miền được phép. Tên nhóm phân biệt hoa thường. Nếu gặp lỗi, kiểm tra cấu hình, đồng hồ máy chủ hoặc dùng OTP.

Dùng cùng nguồn HTTPS cho web, API và WebSocket. Tắt ghi chuỗi truy vấn và giới hạn tần suất tại proxy. Đăng nhập bằng mật khẩu, OTP và OIDC dùng chung cookie `__Host-openroom` và cơ chế thu hồi phiên. Phiên OIDC có hiệu lực tối đa một giờ (hoặc ngắn hơn theo `SESSION_TTL_HOURS`); khởi động lại máy chủ sẽ vô hiệu hóa mọi phiên. Đăng xuất khỏi mọi thiết bị thu hồi mọi phiên của cùng email và ngắt kết nối chủ phòng, nhưng không đăng xuất ở nhà cung cấp. Thay đổi nhóm có hiệu lực khi đăng nhập lại. Bỏ `OIDC_ENABLED` rồi khởi động lại để tắt đăng nhập mới.

## Credentials and storage

Default OTP settings: six digits, five minutes, five attempts and a 30-second request cooldown per address. After sign-in, the browser receives a host-only `__Host-openroom` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/`). No session secret is returned in JSON, read by browser scripts or sent in a join event. The server keeps OTP challenges and SHA-256 session digests only in memory. Restarting invalidates both. Logout does not depend on the JSON store being writable. The fixed OTP session lifetime is **12 hours** by default (`SESSION_TTL_HOURS`, set before issuing sessions). Signing in replaces this browser’s previous session across Home and Admin.

In `/home` or `/admin`, select the sign-out icon and choose **Sign out of this browser** or **Sign out of all devices**. The latter revokes every login for your email, including this one, not other accounts. Expiry and revocation disconnect affected hosts even during a break, release media and stop recording. Save recordings before signing out. Sign in again and reopen your room. Guests still use an invite and display name, without login.

**Proxy and CSRF:** serve the client, API and Socket.IO on one dedicated HTTPS origin. Preserve the external `Host` including any non-default port, `Origin`, cookies and Fetch Metadata; do not add permissive CORS. All non-GET API calls (including setup, login, logout and WebM uploads) require a matching `Origin` and `X-OpenRoom: 1`. Browsers set Origin automatically. Socket.IO checks Origin on upgrades and polling; same-origin polling GETs without Origin use `Sec-Fetch-Site`. HTTP origins are accepted only on loopback (`localhost`, `127.0.0.1`, `[::1]`); Secure remains mandatory. If a browser rejects Secure cookies on loopback HTTP, use local HTTPS. Do not share this hostname with unrelated services, even on other ports.

Protect the browser profile and the server data directory. The standalone local demo and CI explicitly set the compatibility flag `LOG_OTP=1` to return `debugCode` in the response, never the log. `DEBUG` alone does not enable it. See [security](../SECURITY.md).

## Upgrading an existing installation

1. **Back up before starting the new build.** Finish meetings, record the current revision and stop the single writer. Make a tested encrypted backup outside the checkout of `.env` (if present), the complete `DATA_DIR`, any separate recordings and all keys. Protect logs and old snapshots too. Keep directories private (`0700`) and files owner-only (`0600`).
2. Keep the **same** data mount and project: existing `openroom.json`, rooms, invites, history, recordings, `first-run.json` if present and all vaults. Keep `mail.vault` with its original `MAIL_VAULT_KEY`, plus any `mail-settings.vault` with its original key (`mail-settings.key` if generated locally). Preserve `SMTP_*`, `RESEND_API_KEY`, `FROM_EMAIL`, OIDC and Drive settings and keys. Remove obsolete `MAIL_SETUP_*` variables, **not** the vault key. There is no separate mail bootstrap. Very old plaintext credentials in JSON aren't imported: replace those credentials securely before upgrading.
3. Review [port bindings](deployment.md#ports), especially behind NAT. Keep the original Compose profiles and any custom mounts. Upgrade client and server together on a restricted network, recreate both and refresh old tabs. Sessions and pending codes expire. If setup appears or data is missing, **stop** and verify the mount. Don't claim again, reset the window or start with empty data.
4. For a configured administrator without a password, sign in at `/admin` with the **existing email OTP or configured OIDC** and choose **Add a password**. If neither works, restore the original mail or identity-provider configuration; an unverified visitor cannot enroll. Confirm password login in a new browser before changing mail. Check a known room, recordings, mail delivery if used and a two-browser meeting.
5. To roll back, isolate and stop the service and restore the previous build with its matching protected backup. This can discard newer activity and may restore old sessions. Review exposed credentials separately. Never rotate an encryption key without migrating its vault.

<a id="nang-cap"></a>

### Nâng cấp máy đã có quản trị viên

1. Kết thúc cuộc họp, ghi lại bản mã nguồn đang dùng và dừng máy chủ. **Sao lưu mã hóa và thử khôi phục trước khi nâng cấp**: `.env` nếu có, toàn bộ `DATA_DIR`, bản ghi ở thư mục riêng và các khóa.
2. Gắn lại đúng thư mục cũ gồm `openroom.json`, phòng, lịch sử, bản ghi và các tệp mã hóa. Giữ `mail.vault` với đúng `MAIL_VAULT_KEY`, `mail-settings.vault` với khóa tương ứng (kể cả `mail-settings.key` nếu có). Giữ `SMTP_*`, `RESEND_API_KEY`, `FROM_EMAIL`, cấu hình OIDC, Drive, cổng và profile TURN. Chỉ bỏ các biến `MAIL_SETUP_*` đã lỗi thời, không bỏ khóa mã hóa.
3. Cập nhật máy chủ và giao diện cùng lúc trong mạng riêng. Nếu thấy trang tạo tài khoản quản trị, dừng lại và kiểm tra thư mục đã gắn. Không xóa dữ liệu hay nhận quyền lần nữa. Quản trị viên cũ chưa có mật khẩu đăng nhập `/admin` bằng OTP hoặc OIDC đang dùng rồi chọn **Thêm mật khẩu đăng nhập**. Nếu không vào được, khôi phục cấu hình gửi thư hoặc OIDC cũ.
4. Thử đăng nhập bằng mật khẩu trong cửa sổ mới trước khi đổi cấu hình thư. Kiểm tra phòng cũ, bản ghi và cuộc họp. Nếu phải quay lại, cô lập và dừng dịch vụ, khôi phục bản mã nguồn và bản sao lưu tương ứng; dữ liệu mới hơn có thể mất.

## Tiếng Việt: phiên đăng nhập

Sau khi đăng nhập, quản trị viên và chủ phòng dùng chung một phiên trong trình duyệt. Cookie `__Host-openroom` có các thuộc tính `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`. Phiên OTP hết hạn sau **12 giờ** kể từ khi đăng nhập theo mặc định (`SESSION_TTL_HOURS`). Máy chủ chỉ giữ OTP và mã băm của phiên trong bộ nhớ. Khi khởi động lại, mọi phiên và OTP đều hết hiệu lực. Đăng nhập lại thay thế phiên trước trong trình duyệt này. Khách vẫn vào bằng mã mời và tên hiển thị, không cần OTP.

Trên `/home` hoặc `/admin`, chọn biểu tượng đăng xuất rồi chọn **Đăng xuất khỏi trình duyệt này** hoặc **Đăng xuất khỏi mọi thiết bị**. Lựa chọn thứ hai thu hồi tất cả phiên của cùng địa chỉ email, kể cả phiên hiện tại. Khi phiên hết hạn hoặc bị thu hồi, chủ phòng bị ngắt kết nối ngay cả trong giờ nghỉ và việc ghi hình dừng lại. Hãy lưu bản ghi trước khi đăng xuất. Đăng nhập lại để trở về phòng.

Khi nâng cấp, sao lưu dữ liệu, cập nhật cả máy chủ và giao diện rồi tải lại các thẻ đang mở. Phiên cũ không còn hiệu lực; phòng, lịch sử và bản ghi được giữ lại. Quay lại bản cũ có thể kích hoạt lại phiên cũ chưa hết hạn. Dùng chung một nguồn HTTPS cho web, API và Socket.IO. Proxy phải chuyển đúng `Host` (kèm cổng), `Origin` và cookie. Yêu cầu ghi cần `Origin` khớp và `X-OpenRoom: 1`. Nếu trình duyệt chặn cookie `Secure` trên HTTP cục bộ, hãy dùng HTTPS.

## REST API

| Method & path | Auth | Purpose |
|---|---|---|
| `GET, POST /api/admin/keys` | Admin cookie | List metadata and audit entries, or issue a scoped key once |
| `POST /api/admin/keys/:id/rotate` | Admin cookie | Replace a key without extending expiry |
| `DELETE /api/admin/keys/:id` | Admin cookie | Revoke a key |
| `POST /mcp` | Bearer API key, not cookie | [Room and invitation tools](mcp.md) |
| `GET /api/admin/status` | — | Administrator and setup availability flags |
| `POST /api/admin/setup` | — (once) | Claim during the open window and set the session cookie |
| `POST /api/auth/password` | — | Administrator email and password sign-in |
| `POST /api/admin/password` | Admin cookie | Enroll a password for an existing admin without one |
| `GET`, `PUT`, `DELETE /api/admin/mail` | Admin cookie | Inspect non-secret settings, save or turn off mail |
| `POST /api/admin/mail/test` | Admin cookie | Test delivery to the administrator |
| `POST /api/auth/request-otp` | — | Email a 6-digit code (domain-checked) |
| `POST /api/auth/verify-otp` | — | Set session cookie |
| `GET /api/auth/oidc/start` | Optional | Begin browser-bound organization sign-in |
| `GET /api/auth/oidc/callback` | Flow cookie + state | Validate provider response and set session cookie |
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
