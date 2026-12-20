# Optional self-hosted TURN

[Tiếng Việt](turn.vi.md) · [Deployment](deployment.md)

Leave all ICE settings unset for direct media with no STUN/TURN. For networks that block direct media, run the `turn` profile **on the Linux SFU host**. No public service or automatic IP lookup is used. HTTPS/WSS is still required. TURN sees client IPs and timing; WebRTC encryption terminates at the SFU, not end to end. `relay` changes the media address seen by the SFU, not the IP visible to the web front end.

## Enable

1. Start from the [server `.env`](deployment.md#ports), **not** the demo. Use a public IPv4 `ANNOUNCED_IP` assigned to the host. For 1:1 NAT set `TURN_LISTEN_IP` to the actual local interface IPv4 (also used to publish RTC unless `RTC_BIND_IP` overrides it), forward ports unchanged and verify that this host can reach its own public SFU address (hairpin NAT). If not, use a separate relay you operate. Synchronize clocks.
2. In a private shell with tracing off, generate the secret **once** (do not append a duplicate key). Protect `.env`, Docker access and backups. Do not print expanded Compose config, log signaling payloads or use a `VITE_` variable.

```sh
chmod 600 .env
printf '\nTURN_SHARED_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
```

3. Leave `TURN_URLS`, `STUN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` unset. Optional: `TURN_TTL_SECONDS=3600` (integer 300–3600); `ICE_TRANSPORT_POLICY=all` allows direct and relay candidates, `relay` requires TURN with **no** direct fallback. Unknown policies or incomplete settings stop startup. The secret enables issuance; **also** select the profile to run the relay. Keep these settings in `.env`, not conflicting shell overrides.

```sh
docker compose --profile turn config --quiet
docker compose --profile turn up -d --build --wait
docker compose --profile turn ps
```

## Firewall: configure both layers

Apply each row at **both** the cloud security group/network ACL and the host firewall (UFW/iptables or nftables). Allow corresponding return traffic, including outbound UDP from relay ports to SFU media ports. Restrict sources to your networks where possible. Account for NAT and Docker forwarding: published SFU ports may bypass UFW INPUT; enforce restrictions in `DOCKER-USER` or equivalent forwarding rules. coturn uses host networking, not Docker port publishing.

| Inbound destination | Protocol | Source / purpose |
|---|---|---|
| 443; 80 only if needed | TCP | Browsers to HTTPS proxy; redirects/certificates |
| 3478 | UDP **and** TCP | Browsers to coturn; TCP here is not TLS |
| 50000–50255 | UDP | SFU to coturn relay sockets; restrict to actual SFU source addresses |
| `RTC_MIN_PORT`–`RTC_MAX_PORT` (Compose default 52400–52431) | UDP **and** TCP | Direct media and relay to SFU; in relay-only mode restrict to the relay |

Keep the ranges separate and free. No TURN TLS/DTLS listener (do not open 5349), CLI or public Node port 3000. The relay allows only the announced SFU IP as peer, **not** a specific port; limit relay egress to the SFU RTC UDP range and isolate other services. Budget bandwidth and ports: 256 total allocations, 8 per username, not 256 guaranteed participants. Each browser may allocate several. Only share invites with trusted users.

## Verify, maintain and disable

- Test `relay` from another network with two browsers. Confirm a **selected** `relay` candidate and increasing inbound decoded frames and audio energy, then repeat with browser UDP blocked. A healthy web page is not proof. With a 300-second TTL, wait past expiry before publishing on an idle transport and test a break/resume. Never publish raw WebRTC stats.
- Joined peers receive temporary TURN REST credentials per transport, not the shared key. The client updates ICE servers at half-life for future allocations without restarting active media. Sleeping tabs can miss timers; reconnect if needed. Closing a transport stops renewal, not reuse of an already issued credential until expiry. Expiry does not necessarily end an active allocation.
- Rotate between meetings: replace the secret with 32 new random bytes encoded as 64 hex digits, recreate **both** server and coturn with `--profile turn up -d --force-recreate` and reload clients. Include the profile during upgrades. To disable, run `docker compose --profile turn stop coturn`, remove TURN settings and `relay`, recreate the server, then close TURN firewall ports.
- Separate self-hosted coturn **instead**: omit the profile, set comma-separated `TURN_URLS` (`turn:` or `turns:`) with the same REST secret on both systems. The legacy static `TURN_USERNAME` + `TURN_CREDENTIAL` pair is an alternative **without** the secret or TTL; browsers can read and reuse it. Never use third-party endpoints. Ownership cannot be inferred from a URL.

Local checks after [the standard builds](../CONTRIBUTING.md): `node client/test/turn.mjs` (Node 22.18+), `node loadtest/turn-compose.mjs` (Compose plugin or `COMPOSE_BIN` standalone), `node loadtest/turn-flow.mjs` (free loopback 31013 and RTC 53300–53340). These check configuration, renewal and signaling, not live relay playback.
