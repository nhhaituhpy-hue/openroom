# Deploy on one server

The [demo](../compose.demo.yaml) is only for a trusted computer. This guide uses [docker-compose.yml](../docker-compose.yml), the production-oriented starting point. You supply the Linux host, DNS, certificate, firewall, email delivery, monitoring and backups. Start with a small group and verify the network path before a public event.

## 1. Prepare the host

Use Docker Engine 28 or newer with the Compose plugin on a recent Linux distribution. Check `docker compose version` and `docker info`. The server image uses Node 22 on Debian Trixie with a native mediasoup worker. For the locked mediasoup 3.34.1 Linux x64 kernel-7 prebuild, Bookworm lacks GLIBC 2.38, GLIBCXX 3.4.31 and CXXABI 1.3.15. A subsequent “python not found” can be a symptom of falling back to a source build. Do not skip installation scripts: the Dockerfile starts and closes a worker during the build. A successful TypeScript build alone is insufficient. Make sure the Docker builder can reach npm and download the worker for the target CPU and kernel.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
umask 077
cp .env.example .env
```

If you cloned under a restrictive umask, make the public `coturn/start.sh` script readable by the non-root relay (`chmod 0644 coturn/start.sh`); keep `.env` at `0600` and never make the data directory world-readable.

Edit the root `.env` before starting anything. The following is an example, not a working public IP or a universal capacity recommendation. Replace the documentation IP, domain and sender. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS` in the server environment. Use STARTTLS (default port 587) or set `SMTP_SECURE=1` for implicit TLS on 465. Without `SMTP_HOST`, configure a sending-only `RESEND_API_KEY` instead. Use a different project directory and data store from the local demo.

```dotenv
ANNOUNCED_IP=203.0.113.10
HTTP_PORT=127.0.0.1:8080
MEDIA_WORKERS=2
MAX_PEERS_PER_ROOM=30
RTC_MIN_PORT=51000
RTC_MAX_PORT=51127
FORWARD_POLICY=active-speakers
FROM_EMAIL=OpenRoom <class@example.org>
DATA_DIR=./data
```

`HTTP_PORT` is the host side of a Compose port mapping. The example assumes an HTTPS reverse proxy **on the host**. For a containerized proxy, configure a private Docker network instead of pointing it at the proxy container's own loopback. The bundled nginx forwards API and signaling to `server:3000`; leave this internal port unchanged. Do not publish the Node HTTP port.

Keep `LOG_OTP` and `DEBUG` **unset**. Never copy demo credentials or its data volume. Restrict the host to administrators before setup. The first valid setup request claims the admin account.

## 2. Start privately

For the optional first-run Resend form, **before claiming admin** see [one-time mail setup / Thiết lập gửi thư một lần](#setup-mail).

```sh
docker compose config --quiet
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/health
```

Check for `ok: true` and a positive worker count. If using SSH from your workstation, forward a free local port to the loopback HTTP listener:

```sh
ssh -N -L 18080:127.0.0.1:8080 operator@your-server
```

For HTTPS with a publicly trusted certificate, point an unproxied DNS A record at the static IPv4. You may enable the HTTP-01 challenge and HTTP redirect on port 80 before setup, but keep HTTPS restricted at **both** firewall layers to the operator’s address. Do not serve the app or accept setup requests over plain HTTP. The first valid setup request wins; hiding only the `/admin` HTML is insufficient. Do not publish the proxy upstream on all interfaces.

On the workstation visit `http://127.0.0.1:18080/admin`. Complete [the wizard](getting-started.md). Verify OTP delivery and login on the restricted HTTPS origin: the browser uses a Secure, host-only cookie. For a Resend sandbox with no verified domain, leave `SMTP_HOST` empty, set a sending-only `RESEND_API_KEY` in `.env`, keep the sandbox sender, and use the Resend account owner’s email only. This does not enable delivery to other users. This tunnel is for setup, not the media path. Check that `GET /api/admin/status` reports `configured: true` before opening web access. If the wizard reappears after an update, isolate the service and check the data mount before doing anything else.

## 3. Open web and media access

**Remove the temporary gate after claim.** Site-wide HTTP Basic Auth is only an optional extra lock while waiting for the owner, not the OpenRoom login. After `configured: true` and a successful admin OTP login, remove the temporary `basic_auth` (older Caddy: `basicauth`) block before inviting guests. Validate and reload Caddy. Preserve HTTPS, security headers, proxy routes and application authentication. OpenRoom shows a reminder after setup; it cannot change your external proxy.

**Gỡ khóa tạm sau khi nhận quyền quản trị.** Basic Auth cho toàn trang chỉ là lớp bảo vệ bổ sung trong lúc chờ chủ máy nhận quyền admin. Sau khi xác nhận `configured: true` và đăng nhập admin bằng OTP thành công, gỡ khối `basic_auth` (Caddy cũ: `basicauth`) tạm trước khi mời người dùng. Kiểm tra cấu hình rồi tải lại Caddy. Giữ HTTPS, các header bảo mật, tuyến proxy và xác thực trong ứng dụng. OpenRoom nhắc sau khi cài đặt, không tự sửa proxy bên ngoài.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Check from a fresh private browser without stored credentials / Kiểm tra bằng cửa sổ riêng tư chưa đăng nhập:

- `/` → 200, no password prompt / không hỏi mật khẩu.
- `/admin` → admin sign-in, not the dashboard / hiện đăng nhập quản trị, không hiện bảng điều khiển. `/api/admin/config` → 401.
- `/setup-mail` → closed, no editable fields / đã đóng, không còn ô nhập. The app serves a closed page and `/api/setup-mail` returns 410. To close both at the proxy, add the following **after claim only** / Ứng dụng trả 410 cho API. Để chặn cả trang lẫn API ngay tại Caddy, chỉ thêm đoạn sau **sau khi nhận quyền admin**:

```caddyfile
@closed path /setup-mail /setup-mail/* /setup-mail.html /api/setup-mail /api/setup-mail/*
respond @closed 410
```

- Point the meeting hostname to the server. Terminate TLS at a reverse proxy. Allow TCP 443 and, if required for certificate issuance or redirection, TCP 80. A minimal Caddy configuration for a host-based proxy is:

  ```caddyfile
  class.example.org {
      reverse_proxy 127.0.0.1:8080
  }
  ```

- Proxy the whole site, including `/socket.io/` WebSocket upgrades and `/api/`. Allow recording uploads of at least 32 MiB and long-lived connections. Exclude invite paths, query strings (including OAuth callbacks), Referer, authorization headers and bodies from all proxy and application logs. Apply request limits to authentication and setup routes without throttling normal signaling.
- Allow the selected media range on **both UDP and TCP** in the host firewall and provider security rules. If behind NAT, forward the same ports without renumbering. Verify Docker's published ports as well as the host firewall. A DNS or HTTPS proxy alone does not carry the media.
- Set `ANNOUNCED_IP` to the reachable media IP, not loopback or a Docker bridge address. Match the range exactly. A port collision or a huge published range can prevent Docker startup. Plan capacity across all simultaneous rooms, not just one.
- No STUN/TURN service is used by default. For restrictive networks see [optional self-hosted coturn](turn.md) · [Tiếng Việt](turn.vi.md). Follow the profile-specific startup, firewall and upgrade steps and test from a different network.

## 4. Operate and upgrade

Keep `.env` and `./data` private. The default bind mount stores `openroom.json` and `recordings/` under `./data`; custom paths need their own persistent mounts. Use a single server process against this data. Do not share the store across replicas.

Before upgrading, [prepare the credential migration](auth.md#upgrading-an-existing-installation), let meetings finish, note `git rev-parse HEAD`, stop the stack with `docker compose stop`, and make a protected backup of `.env` and `data/` outside the checkout. Verify it can be restored. Review [changes](../CHANGELOG.md), fast-forward a clean checkout to the chosen revision, then run `docker compose up -d --build --wait`. Recheck health, admin state and a two-browser meeting. To roll back, stop the stack and use the previous revision with a compatible backup; restoring old data can discard newer activity.

For diagnostics, run `docker compose logs --tail=50 server` locally. The server-only `/debug` endpoint is sensitive and is not proxied by the bundled nginx. Do not post raw output. See [support](../SUPPORT.md), [security](../SECURITY.md) and [capacity planning](capacity-planning.md).

<a id="setup-mail"></a>

## Optional one-time Resend setup · Thiết lập Resend một lần

### English

**Off by default.** Prefer your own SMTP. Existing `SMTP_HOST` (first priority) and `RESEND_API_KEY` deployments need no changes. This is a private, single-server **first boot** option, not a password reset or a key rotation page. A configured admin, SMTP settings (host/user/password), `RESEND_API_KEY`, an existing mail vault or demo OTP mode closes it. An unavailable vault never enables replacement.

1. Restrict **the entire site**, including `/setup-mail`, `/api/setup-mail` and the unauthenticated first `/api/admin/setup`, to the operator at both firewalls and the HTTPS proxy until claim and login. Bind nginx to loopback; do not expose Node. Use a valid certificate, preserve the original `Host` including any non-default port, and never log bodies, form data or credentials. No external form scripts or analytics. Remove any old host-specific `/setup-mail` proxy override after validating the bundled page privately. Both routes now go through the normal client nginx, not a privileged helper.
2. Before `/admin`, set the following in the **server** environment (`.env`, mode 0600, not Vite). Leave SMTP credentials and `RESEND_API_KEY` empty, `LOG_OTP=0`. Replace the example addresses; use a verified sending domain and one mailbox you control. Generate **two independent** random 32-byte values, each encoded as 64 lowercase hex characters (`openssl rand -hex 32` twice in a private terminal). Do not use the labels below as values.

   ```dotenv
   FROM_EMAIL=OpenRoom <mail@example.org>
   MAIL_SETUP_ORIGIN=https://room.example.org
   MAIL_SETUP_TO=operator@example.org
   MAIL_SETUP_TOKEN=<temporary random setup code>
   MAIL_VAULT_KEY=<different permanent encryption key>
   ```

3. Start with `docker compose up -d --build --wait`. Visit `/setup-mail` on that exact HTTPS origin (no path or trailing slash in the variable). Enter the temporary code and a Resend key restricted to sending from that domain. **Never enter the vault key**. Click **Send test and save**. The server sends to the configured address only. It requires a successful Resend response with a message ID, not proof of inbox delivery. If rejected or timed out, no new key is saved. If the result is unclear, reload before retrying: a test message may already have been sent. Check the inbox separately.
4. After saving, the form closes, the setup API returns 410 and the key is never displayed. Finish `/admin` privately (leave the sender blank to use `FROM_EMAIL`), verify OTP login. Remove `MAIL_SETUP_TOKEN`, `MAIL_SETUP_TO` and `MAIL_SETUP_ORIGIN` from the environment and recreate the server and client before opening access. Keep `FROM_EMAIL`, the same `MAIL_VAULT_KEY` and the persistent `DATA_DIR` mount. The saved key is active immediately; recreating the server clears sessions, not the admin account. Keep setup routes private or deny them at the proxy afterwards.
5. Back up `DATA_DIR/mail.vault` (AES-256-GCM, mode 0600, local filesystem with hard links) with the data directory and protect the encryption key separately. Never print expanded Compose configuration. A missing or wrong vault key prevents use; restore the matching pair rather than deleting the vault. To rotate, provision a new server-side `RESEND_API_KEY` (overrides the vault), recreate and verify, then revoke the old credential. Keep the override in place until the old vault is retired securely. Never replace `.env` or `data/` with examples during upgrades.

### Tiếng Việt

**Mặc định tắt.** Ưu tiên SMTP riêng. Máy đã dùng `SMTP_HOST` hoặc `RESEND_API_KEY` không cần đổi. Đây là bước cài đặt riêng trên một máy chủ mới, không phải nơi đặt lại tài khoản hay đổi khóa. Trang đóng nếu đã có admin, thông tin SMTP (máy chủ, tên đăng nhập hoặc mật khẩu), `RESEND_API_KEY`, tệp `mail.vault` hoặc đang bật OTP thử nghiệm. Tệp lỗi không cho phép ghi đè.

1. Chỉ cho người vận hành truy cập **toàn bộ trang** qua HTTPS tại cả hai lớp tường lửa và proxy, kể cả `/setup-mail`, `/api/setup-mail` và `/api/admin/setup` trước khi nhận quyền admin và đăng nhập. Chỉ mở nginx trên loopback, không công khai Node. Dùng chứng chỉ hợp lệ, giữ nguyên `Host` và cổng của địa chỉ ngoài. Không ghi log nội dung yêu cầu, biểu mẫu hay khóa. Không chèn mã theo dõi. Nếu từng dùng script riêng, sau khi kiểm tra trang tích hợp trên mạng riêng, gỡ tuyến cũ dành cho `/setup-mail` để cả hai đường dẫn qua nginx của ứng dụng.
2. Trước khi vào `/admin`, đặt các biến theo khối mẫu ở trên trong `.env` máy chủ (quyền 0600, không đặt trong Vite). Để trống thông tin SMTP và `RESEND_API_KEY`, đặt `LOG_OTP=0`. Dùng `FROM_EMAIL` thuộc miền gửi đã xác minh, `MAIL_SETUP_TO` là một hộp thư bạn quản lý, `MAIL_SETUP_ORIGIN` là địa chỉ HTTPS chính xác, không có đường dẫn hoặc dấu `/` cuối. Chạy `openssl rand -hex 32` hai lần trong terminal riêng để tạo hai giá trị khác nhau: mã tạm `MAIL_SETUP_TOKEN` và khóa mã hóa lâu dài `MAIL_VAULT_KEY`.
3. Chạy `docker compose up -d --build --wait`. Mở `/setup-mail`, nhập mã tạm và khóa Resend chỉ có quyền gửi trên miền đó. **Không nhập khóa mã hóa**. Chọn **Gửi thử và lưu**. Máy chủ chỉ gửi tới hộp thư đã cấu hình và chỉ lưu sau khi Resend chấp nhận, trả mã thư. Nếu bị từ chối hoặc hết thời gian, khóa mới không được lưu. Nếu mất kết nối, tải lại trang trước khi thử lại vì thư có thể đã gửi. Tự kiểm tra hộp thư để xác nhận đã nhận được thư.
4. Lưu xong, biểu mẫu tự đóng, API trả 410 và không hiện lại khóa. Hoàn tất `/admin` trong mạng riêng (để trống ô người gửi nếu dùng `FROM_EMAIL`) rồi thử đăng nhập OTP. Gỡ `MAIL_SETUP_TOKEN`, `MAIL_SETUP_TO`, `MAIL_SETUP_ORIGIN` và tạo lại server cùng client trước khi mở truy cập. Giữ nguyên `FROM_EMAIL`, `MAIL_VAULT_KEY` và thư mục `DATA_DIR` gắn bền. Khóa dùng được ngay; tạo lại server làm mất phiên đăng nhập, không xóa tài khoản admin. Tiếp tục giới hạn hoặc chặn các đường dẫn thiết lập ở proxy.
5. Sao lưu `DATA_DIR/mail.vault` (AES-256-GCM, quyền 0600, hệ tệp cục bộ hỗ trợ liên kết cứng) cùng dữ liệu và bảo quản khóa mã hóa riêng. Không in cấu hình Compose đã bung biến. Nếu mất hoặc sai khóa, khôi phục đúng cặp thay vì xóa tệp. Khi đổi khóa, đặt `RESEND_API_KEY` mới ở máy chủ (ưu tiên hơn tệp), tạo lại dịch vụ và kiểm tra trước khi thu hồi khóa cũ. Giữ biến mới cho tới khi xử lý an toàn tệp cũ. Khi nâng cấp, không chép đè `.env` hoặc `data/` bằng bản mẫu.
