# Advanced deployment on one server

[Five-minute install](install.md) · [Cài trong năm phút](install.vi.md) · [Triển khai máy chủ](#trien-khai) · [Upgrade checklist](auth.md#upgrading-an-existing-installation)

Use [docker-compose.yml](../docker-compose.yml). A new local install needs no `.env`. **Already running OpenRoom?** Stop the writer, back up first and keep your existing configuration and data. Never copy example files over a working installation.

## 1. Open the setup wizard

Use Docker Engine 28 or newer with Compose 2.24 or newer (optional `env_file` support) on a recent Linux distribution. Check `docker compose version` and `docker info`. The server image uses Node 22 on Debian Trixie with a native mediasoup worker. For the locked mediasoup 3.34.1 Linux x64 kernel-7 prebuild, Bookworm lacks GLIBC 2.38, GLIBCXX 3.4.31 and CXXABI 1.3.15. A subsequent “python not found” can be a symptom of falling back to a source build. Do not skip installation scripts: the Dockerfile starts and closes a worker during the build. A successful TypeScript build alone is insufficient. Make sure the Docker builder can reach npm and download the worker for the target CPU and kernel.

**Open the web page immediately after deployment. The first person to finish step 1 becomes the administrator.** Setup then closes permanently for this installation. No SSH code, IP allowlist, VPN, mail service or environment file is required. Never use plain HTTP over a remote network. Keep `LOG_OTP` and `DEBUG` unset.

**Optional hardening for a network deployment:** limit the entire site (including the API) to the operator using a firewall, HTTPS proxy, or VPN until sign-in succeeds. The time window limits exposure but does not prove identity.

From a clean clone use `docker compose up` as in the [local guide](install.md), or run detached:

```sh
docker compose config --quiet
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8088/health
```

Look for `ok: true` and a positive worker count. Open `http://localhost:8088` locally or your HTTPS site remotely. **Optional:** if you chose to keep the listener private, an SSH tunnel is another way to reach the wizard, **not** the media:

```sh
ssh -N -L 127.0.0.1:18088:127.0.0.1:8088 operator@your-server
```

Only for that tunnel, use `http://localhost:18088` on the workstation. Create the administrator account, skip email or configure it after sign-in. If the browser blocks Secure cookies on localhost, use an operator-only HTTPS origin. Verify `GET /api/admin/status` reports `configured: true`. Never run setup over plain HTTP on a remote network.

<a id="setup-window"></a>

### If the first-run window closes · Khi hết thời hạn thiết lập

- On a **never-claimed** server, setup is open for 15 minutes from first server boot. `SETUP_WINDOW_MINUTES` accepts whole minutes from 1 to 60. `DATA_DIR/first-run.json` preserves the window across restarts. `SETUP_LOCKED=1` disables setup; it doesn't pause the clock.
- First confirm the correct volume is mounted and restrict access again. If setup expired, set `SETUP_LOCKED=0` and give `SETUP_RESET_ID` a **new, unique, non-secret** value in the root `.env` (create privately if absent). Run `docker compose up -d --force-recreate --wait` with your original profiles. Each ID works once. Remove the ID after setup. A plain restart doesn't reload `.env` or grant more time.
- No setting reopens setup on a claimed server or resets a password. If setup appears on an existing installation, isolate it and restore the correct data mount. Don't delete or edit state files.

Máy chủ **chưa từng có tài khoản quản trị** cho phép thiết lập trong 15 phút từ lần khởi động đầu tiên. `SETUP_WINDOW_MINUTES` nhận số nguyên từ 1 đến 60. Khởi động lại không gia hạn; `SETUP_LOCKED=1` khóa thiết lập. Nếu hết giờ, kiểm tra đúng vùng dữ liệu và giới hạn truy cập cho người vận hành. Trong `.env`, đặt `SETUP_LOCKED=0`, chọn một giá trị mới, không bí mật, chưa dùng cho `SETUP_RESET_ID`, rồi chạy lệnh tạo lại dịch vụ ở trên. Mỗi giá trị chỉ có tác dụng một lần. Gỡ biến này sau khi hoàn tất. Không thể dùng cách này để đổi mật khẩu hay đặt lại tài khoản quản trị. Không xóa dữ liệu.

<a id="ports"></a>

## 2. Configure web and media ports

For remote guests, add the overrides you need to `.env` in the project root (mode `0600`; use `umask 077` before creating it). See [.env.example](../.env.example). Example for a host-based HTTPS proxy and a directly assigned IPv4; **replace** the documentation address. Size the range and worker count for your own deployment.

```dotenv
HTTP_PORT=127.0.0.1:8088
ANNOUNCED_IP=203.0.113.10
RTC_MIN_PORT=51000
RTC_MAX_PORT=51127
MEDIA_WORKERS=2
MAX_PEERS_PER_ROOM=30
```

- `HTTP_PORT` is the host side of the client mapping. Existing `127.0.0.1:8080` still works; use that upstream port in the proxy. A bare `80` publishes HTTP on all interfaces: don't use it for private setup. A containerized proxy needs a private Docker network, not the proxy's own loopback. Keep `server:3000` internal.
- Without overrides the host publishes `127.0.0.1:8088` and `127.0.0.1:52400–52431` (UDP and TCP). `ANNOUNCED_IP` defaults to `127.0.0.1` and tells browsers where to send media. Docker binds RTC to `RTC_BIND_IP`, otherwise `TURN_LISTEN_IP` if set, otherwise the announced IPv4. **Behind NAT or with a DNS name**, set `RTC_BIND_IP` to a local host IPv4 or `0.0.0.0` (all IPv4 interfaces) unless the correct `TURN_LISTEN_IP` is already set. Don't bind a public IP the host doesn't own. Do not advertise `0.0.0.0`.
- Keep any existing explicit range. If you previously relied on implicit ports, set them explicitly before upgrading. Check for conflicts on every UDP and TCP port. The small local range is not sized for large rooms. Re-run `docker compose config --quiet` and `docker compose up -d --build --wait` after changing `.env`. Use `--profile turn` with both commands if enabled. Verify published bindings with `docker compose ps`, not just the address in ICE.

## 3. Configure HTTPS, then admit users

Point DNS at the host and terminate TLS at a reverse proxy. Consider limiting TCP 443 to the operator until verification. Allow TCP 80 only if needed for certificates or redirection. A minimal host Caddy example:

```caddyfile
class.example.org {
    reverse_proxy 127.0.0.1:8088
}
```

- Proxy the whole site, including `/socket.io/` WebSocket upgrades and `/api/`. Allow recording uploads of at least 32 MiB and long-lived connections. Exclude invite paths, query strings (including OAuth callbacks), Referer, authorization headers and bodies from all proxy and application logs. Apply request limits to authentication and setup routes without throttling normal signaling.
- Allow the selected media range on **both UDP and TCP** in the host firewall and provider security rules. If behind NAT, forward the same ports without renumbering. Verify Docker's published ports as well as the host firewall. A DNS or HTTPS proxy alone does not carry the media.
- Set `ANNOUNCED_IP` to the reachable media IP, not loopback or a Docker bridge address. Match the range exactly. A port collision or a huge published range can prevent Docker startup. Plan capacity across all simultaneous rooms, not just one.
- No STUN/TURN service is used by default. For restrictive networks see [optional self-hosted coturn](turn.md) · [Tiếng Việt](turn.vi.md). Follow the profile-specific startup, firewall and upgrade steps and test from a different network.

Before widening access, sign in at `/admin` on the final HTTPS origin. In a fresh private window confirm `/` opens the join screen, `/admin` offers sign-in only and `/api/admin/config` returns 401. Then admit the intended users. Share invites from this origin and test two-way sound and video from a different network.

## Optional AI agent access · AI Agent (tùy chọn)

[Configure MCP and API keys](mcp.md) · [Cấu hình MCP và khóa API](mcp.vi.md). For remote MCP only, set `MCP_PUBLIC_ORIGIN` and forward `Authorization` on `/mcp` without logging it. Include `api-keys.json` in protected backups. Với MCP từ xa, đặt `MCP_PUBLIC_ORIGIN` và chuyển tiếp `Authorization` tại `/mcp` nhưng không ghi log. Bảo vệ cả tệp `api-keys.json` khi sao lưu.

## Optional email after sign-in

The administrator can create rooms and share links or QR codes without mail. To send codes or invitations, open mail settings in `/admin`. Choose SMTP (STARTTLS on 587 or implicit TLS on 465) or a sending-only Resend key and a verified sender. Saving a provider sends a test to the administrator. Check the inbox separately; provider acceptance isn't delivery. Only the signed-in administrator can manage mail. Never enter a vault key in the browser, put secrets in client variables or log requests or expanded Compose output.

Existing `SMTP_HOST` settings take precedence over `RESEND_API_KEY`, then the legacy `mail.vault`, until you save a dashboard override. Turning mail off there also overrides server defaults; first ensure you can sign in with a password. Settings saved in Admin are encrypted in `DATA_DIR/mail-settings.vault` with the configured `MAIL_VAULT_KEY` or a server-generated `DATA_DIR/mail-settings.key`. Protect the entire directory: a backup containing both ciphertext and key can be decrypted. Preserve the matching key; changing key sources can lock the vault.

## Operations and upgrades

On the join page, the number beside EN/VI is the client package version. The eight characters after it identify the bundled HTML, scripts and styles, not a Git commit or server version. Reload after an upgrade to check which build the browser received. Select the version to open the OpenRoom repository on GitHub in a new tab.

Trên trang vào phòng, số cạnh EN/VI là phiên bản gói client. Tám ký tự phía sau nhận diện bản dựng HTML, JavaScript và CSS, không phải mã commit Git hay phiên bản máy chủ. Sau khi nâng cấp, tải lại trang để kiểm tra bản mà trình duyệt nhận được. Bấm vào số phiên bản để mở kho mã nguồn OpenRoom trên GitHub trong thẻ mới.

Use one writer. Compose mounts `./data` at `/app/data`; custom paths need their own persistent mounts. Follow the [upgrade and rollback checklist](auth.md#upgrading-an-existing-installation). For coturn, make the public `coturn/start.sh` readable by the relay (`chmod 0644 coturn/start.sh` if needed), never the data or `.env`.

For diagnostics, run `docker compose logs --tail=50 server` locally. The server-only `/debug` endpoint is sensitive and is not proxied by the bundled nginx. Do not post raw output. See [support](../SUPPORT.md), [security](../SECURITY.md) and [capacity planning](capacity-planning.md).

The separate [development demo](../compose.demo.yaml) has its own volume, loopback web port 8080 and `LOG_OTP=1`. It uses the same administrator setup wizard, but test OTPs can appear in API responses. Use fictional data only, never combine the two Compose files or expose the demo.

<a id="trien-khai"></a>

## Triển khai máy chủ cho người dùng từ xa

1. Nếu đã có dữ liệu, [sao lưu và nâng cấp](auth.md#nang-cap), không cài mới. **Mở trang web và [tạo tài khoản quản trị](install.vi.md) ngay sau khi triển khai.** Người hoàn tất bước đầu tiên trước sẽ trở thành quản trị viên. Sau đó, trình thiết lập đóng vĩnh viễn. Không cần SSH, VPN, IP cố định hay dịch vụ gửi thư. Nếu muốn tăng cường bảo vệ, có thể giới hạn toàn bộ trang và API theo IP hoặc VPN cho tới khi đăng nhập thành công. Không bật `LOG_OTP` hoặc dùng bản demo cho máy dùng chung.
2. Giữ web ở `127.0.0.1:8088` sau proxy HTTPS. Trong `.env` riêng tư, đặt `ANNOUNCED_IP` là IPv4 mà khách truy cập được. Docker gắn cổng RTC vào `RTC_BIND_IP`, nếu không có thì dùng `TURN_LISTEN_IP`, sau cùng là `ANNOUNCED_IP`. Nếu qua NAT hoặc dùng tên miền, chọn IP nội bộ của máy cho `RTC_BIND_IP` hoặc `0.0.0.0` để nghe trên mọi giao diện IPv4. Chuyển tiếp nguyên dải `RTC_MIN_PORT`–`RTC_MAX_PORT` cho cả UDP và TCP ở hai lớp tường lửa. Xem [TURN tự quản](turn.vi.md) nếu cần.
3. Chạy lại `docker compose config --quiet` và `docker compose up -d --build --wait` sau khi đổi cấu hình. Giữ profile TURN nếu đang dùng. Đăng nhập lại qua HTTPS, xác nhận cửa sổ ẩn danh không thể thiết lập lại hay xem cấu hình trước khi mở quyền truy cập. Mời khách từ trang HTTPS và thử tiếng, hình qua mạng khác.
4. Không cần dịch vụ gửi thư để tạo phòng. Sau khi đăng nhập `/admin`, bạn có thể chọn SMTP hoặc Resend, gửi thử tới hộp thư của mình và kiểm tra thư đến. Cấu hình lưu tại đây, kể cả lựa chọn tắt gửi thư, được ưu tiên hơn cấu hình máy chủ. Đặt mật khẩu trước khi tắt thư. Bảo vệ bản sao lưu chứa cả dữ liệu đã mã hóa và khóa.
