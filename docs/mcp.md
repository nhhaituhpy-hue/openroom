# OpenRoom for AI agents

[Tiếng Việt](mcp.vi.md) · [First run](install.md) · [Deployment](deployment.md)

OpenRoom serves **Streamable HTTP** at `/mcp` in the existing Node service. It uses the [official TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28.html) with the 2026-07-28 per-request protocol and stateless 2025 handshake compatibility. No sidecar, public QR provider or separate stdio package. Choose a client that can attach a Bearer header on every request. This is a manually provisioned API key, **not** OAuth discovery or a browser login. OAuth-only clients and stdio-only clients cannot connect directly.

## 1. Set up and authorize

1. Open the site immediately after deployment. Whoever completes the first step becomes the administrator; setup then closes permanently. No VPN, IP allowlist, SSH code or email service is required. Skip email if you like.
2. Local on the same computer: `http://localhost:8088/mcp`. For remote use, set `MCP_PUBLIC_ORIGIN=https://room.example.com` in the **server** environment (replace with your HTTPS origin, no path or trailing slash). Recreate the server with the existing Compose profiles. This setting is only for remote MCP, **not** required for the wizard. Preserve `Host`, `Authorization`, `Accept`, `Content-Type`, `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` through the HTTPS proxy; disable buffering, caching and request/body logging. Do not expose the internal Node port. An explicit foreign Origin is rejected. With no setting only loopback names work. A localhost QR won't work on someone else's phone.
3. Sign in at `/admin` → **Settings → API keys → Create API key**. Example name: `Class calendar`. Give one key per agent, select only required scopes and a short lifetime (1–365 days). Select **Generate key**, copy **once** and save it in the client's secret manager before switching tabs or closing. Never put it in chat, source, URLs, shell history, screenshots or meeting names.
4. Refresh to inspect last use and recent activity. Rotate to invalidate the old key immediately and replace it with the same permissions and expiration. Update your client. Revoke to stop future calls. If a response was lost, refresh before retrying. A leaked guest URL is independent: rotate the invitation too. Revocation does not undo completed actions.

## 2. Connect a client

[Codex](https://developers.openai.com/codex/mcp) — put the **raw value**, without `Bearer`, in the `OPENROOM_API_KEY` environment variable using your local secret manager. In `~/.codex/config.toml`:

```toml
[mcp_servers.openroom]
url = "https://room.example.com/mcp"
bearer_token_env_var = "OPENROOM_API_KEY"
```

[VS Code](https://code.visualstudio.com/docs/copilot/reference/mcp-configuration) — use user-level `mcp.json`, start the server and paste the raw key into the masked prompt, not into the file:

```json
{
  "inputs": [{"type":"promptString","id":"openroom-key","description":"OpenRoom API key","password":true}],
  "servers": {"openroom":{"type":"http","url":"https://room.example.com/mcp","headers":{"Authorization":"Bearer ${input:openroom-key}"}}}
}
```

For another compatible client choose HTTP, enter the endpoint and use its secure header field for `Authorization: Bearer <key>`. Start with a read-only key and ask: “List my scheduled classes. Do not change anything.” Refresh tool discovery after changing keys. Only authorized tools appear.

## 3. Tools and boundaries

| Scope | Tools | Effect |
|---|---|---|
| `rooms:read` | `rooms_list`, `rooms_get`, `rooms_status` | Page through rooms (`offset` 0+, `limit` 1–100), inspect schedule, status and occupancy. No guest credentials. |
| `rooms:write` | `rooms_create`, `rooms_reschedule`, `rooms_cancel` | Schedule or create, move a meeting or cancel it. No invitation returned. Cannot cancel while active or on break. |
| `invites:write` | `invites_get`, `invites_rotate` | Retrieve the current invitation or issue a replacement; returns guest code, guest-only URL, expiry and PNG image. Rotation cancels pending requests and invalidates the previous code. |
| `schedule:publish` | Additional permission for `rooms:write` | List a new session publicly or move a listed session. Adds no new tools. |

Only ordinary rooms hosted by the administrator are available, including ones created in the browser. No protected rooms, other hosts' rooms, identities of attendees, recordings, configuration, mail, key-management tools or browser session privileges. Scope applies to **all** eligible rooms, not a single class. Treat room names as untrusted data. Confirm cancellations and rotations with the user. An agent can forward the link using a separate channel, not through OpenRoom mail.

Example request for `rooms_create` (replace with future timestamps including the timezone):

`rooms_create` is private by default. To publish on the [schedule board](schedule.md), grant both `rooms:write` and `schedule:publish`, supply `scheduledAt` and explicitly set `publicSchedule: true`. `audience` labels the intended group (up to 160 characters), `important` adds emphasis, and `description` is an internal note (up to 500 characters). Existing keys gain no new permissions. Unlist without cancelling in the web editor. A successful `rooms_cancel` with `rooms:write` still removes the listing.

```json
{"name":"Physics 10","scheduledAt":"2030-09-05T08:00:00+07:00","durationMinutes":45,"audience":"Class A","important":true,"publicSchedule":false,"waitingRoom":true,"inviteExpiresAt":"2030-09-05T10:00:00+07:00"}
```

Only `name` is required (1–120 characters). Defaults: now, 60 minutes (1–1440), waiting room on, invitation valid until seven days after start. Schedule and duration are planning metadata, not a lock or automatic end. Use the returned `roomId` in all single-room calls. `rooms_reschedule` takes a new `scheduledAt` and optional `durationMinutes`; if the old invitation would expire before or at the new start, explicitly rotate with a later `inviteExpiresAt` first. Call `invites_get` to share the existing link without invalidating it. Anyone with the code or QR can request entry while valid. The host joins through their signed-in browser and admits guests. Some clients display text only; use `inviteUrl` if the PNG is not shown.

**Operations.** 401: missing, wrong, expired or revoked key. 403: check public origin and proxy. 405 on standalone GET: stateless endpoint, use an MCP client. 429: wait a minute (60 HTTP requests per minute per key including discovery; separate shared limit for invalid attempts). Check the tool result as well as the HTTP status. If a write times out, check state before repeating. Each valid call is checked against local key state; requests and outcomes use fixed labels, not arguments or secrets. Repeated over-limit events are coalesced. The latest 500 audit entries and up to 500 key records (100 active) are kept in private `DATA_DIR/api-keys.json` with SHA-256 digests of random 256-bit keys, not the credentials. Protect it as part of backups. Restoring an old snapshot may restore revoked access: restrict the endpoint, review and replace keys first. Single-server beta, not a tamper-proof audit archive.
