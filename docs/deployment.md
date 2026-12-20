# Deploy on one server

The [demo](../compose.demo.yaml) is only for a trusted computer. This guide uses [docker-compose.yml](../docker-compose.yml), the production-oriented starting point. You supply the Linux host, DNS, certificate, firewall, email delivery, monitoring and backups. Start with a small group and verify the network path before a public event.

## 1. Prepare the host

Use Docker Engine 28 or newer with the Compose plugin on a recent Linux distribution. Check `docker compose version` and `docker info`. The server image uses Node 22 on Debian with a native mediasoup worker. Make sure the Docker builder can reach npm and download the worker for the target CPU and kernel.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
umask 077
cp .env.example .env
```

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

```sh
docker compose config --quiet
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/health
```

Check for `ok: true` and a positive worker count. If using SSH from your workstation, forward a free local port to the loopback HTTP listener:

```sh
ssh -N -L 18080:127.0.0.1:8080 operator@your-server
```

On the workstation visit `http://127.0.0.1:18080/admin`. Complete [the wizard](getting-started.md) and verify OTP delivery. This tunnel is for setup, not the media path. Check that `GET /api/admin/status` reports `configured: true` before opening web access. If the wizard reappears after an update, isolate the service and check the data mount before doing anything else.

## 3. Open web and media access

- Point the meeting hostname to the server. Terminate TLS at a reverse proxy. Allow TCP 443 and, if required for certificate issuance or redirection, TCP 80. A minimal Caddy configuration for a host-based proxy is:

  ```caddyfile
  class.example.org {
      reverse_proxy 127.0.0.1:8080
  }
  ```

- Proxy the whole site, including `/socket.io/` WebSocket upgrades and `/api/`. Allow recording uploads of at least 32 MiB and long-lived connections. Exclude invite paths, query strings (including OAuth callbacks), Referer, authorization headers and bodies from all proxy and application logs. Apply request limits to authentication and setup routes without throttling normal signaling.
- Allow the selected media range on **both UDP and TCP** in the host firewall and provider security rules. If behind NAT, forward the same ports without renumbering. Verify Docker's published ports as well as the host firewall. A DNS or HTTPS proxy alone does not carry the media.
- Set `ANNOUNCED_IP` to the reachable media IP, not loopback or a Docker bridge address. Match the range exactly. A port collision or a huge published range can prevent Docker startup. Plan capacity across all simultaneous rooms, not just one.
- The supplied client does not configure TURN servers. Installing a TURN daemon alone does not add relay candidates. Some restrictive networks will fail until the client has an appropriate ICE configuration. Test from a different network with an actual microphone and camera.

## 4. Operate and upgrade

Keep `.env` and `./data` private. The default bind mount stores `openroom.json` and `recordings/` under `./data`; custom paths need their own persistent mounts. Use a single server process against this data. Do not share the store across replicas.

Before upgrading, [prepare the credential migration](auth.md#upgrading-an-existing-installation), let meetings finish, note `git rev-parse HEAD`, stop the stack with `docker compose stop`, and make a protected backup of `.env` and `data/` outside the checkout. Verify it can be restored. Review [changes](../CHANGELOG.md), fast-forward a clean checkout to the chosen revision, then run `docker compose up -d --build --wait`. Recheck health, admin state and a two-browser meeting. To roll back, stop the stack and use the previous revision with a compatible backup; restoring old data can discard newer activity.

For diagnostics, run `docker compose logs --tail=50 server` locally. The server-only `/debug` endpoint is sensitive and is not proxied by the bundled nginx. Do not post raw output. See [support](../SUPPORT.md), [security](../SECURITY.md) and [capacity planning](capacity-planning.md).
