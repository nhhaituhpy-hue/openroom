# Security policy

## Report privately

Use [GitHub private vulnerability reporting](https://github.com/nhhaituhpy-hue/openroom/security/advisories/new). Do not open a public issue for a suspected vulnerability. Include the affected commit, deployment type, impact and minimal steps using your own disposable room. Remove real participant details, links, access tokens, OTPs and private keys. Do not test systems you do not own or have permission to assess.

Security fixes target `main`. There are no maintained backport branches or guaranteed response times. The maintainer will assess the report privately and coordinate disclosure with the reporter. For ordinary configuration questions, see [support](SUPPORT.md).

[Release checks, image verification and pending independent review / Kiểm tra phát hành, xác minh ảnh và tình trạng đánh giá độc lập](docs/release-security.md)

## Operator checklist

- Open the wizard immediately after deployment. Optional hardening: isolate the site and API until the administrator signs in. **The first valid claim wins** without email verification. Keep setup private until administrator sign-in is confirmed. The [15-minute window and lock](docs/deployment.md#setup-window) are not access controls for a public site. Neither restarting nor rearming can replace the administrator account.
- Never run the local demo in a shared environment. `LOG_OTP=1` returns login codes in API responses and the client fills them in. Never enable it on a shared instance. `DEBUG` does not enable demo login. Keep debug logging off. Recreate containers after changing environment variables.
- Serve the web application over HTTPS. Keep the Node HTTP port and `/debug` private. Restrict and rotate logs: they may include addresses, display names, room identifiers and invite codes.
- An invite is sufficient for guest access; display names do not verify identity. Restrict the host domain list. An allowed domain includes subdomains. Do not use `*` unless you intend to allow any email domain.
- Protect `.env`, `data/`, backups and browser sessions. The JSON store contains private invites, email addresses and history. Older snapshots may also contain login and provider secrets. [Back up before upgrading](docs/auth.md#upgrading-an-existing-installation). Preserve the matching mail and Drive keys. Local `mail-settings.key` and `drive-settings.key` files can share `data/` with their encrypted vaults; encrypt backups independently. Use one writer and encrypted backups. Restrict access to the host and Docker daemon.
- Default WebRTC transport encryption terminates at the SFU. [Optional E2EE](docs/e2ee.md) is a beta for Chromium-based browsers: it protects audio and video only, with trusted clients and separate key exchange. Chat is not end-to-end encrypted, and there is no forward secrecy. The recording ban in protected rooms and the wrong-key check are enforced by the client only; the server does not enforce them, so a modified client can still record or join signaling (it just cannot decrypt the media). Get consent before recording and set a retention policy for local and exported copies.

- STUN/TURN is empty by default, so no public STUN/TURN operator sees
  participant IPs or session timing. Your ISP, hosting provider, reverse
  proxy, SMTP provider and Google Drive (if connected) still see the
  metadata that passes through them. If some networks cannot reach the SFU directly, run your
  own [coturn profile](docs/turn.md) or set `TURN_URLS` for your own relay; a public
  STUN/TURN operator would learn participant IPs and connection timing.
  `ICE_TRANSPORT_POLICY=relay` forces media through your TURN server and
  uses the relay address for media at the SFU. The relay and web front end
  still see source addresses. Protect the shared secret, Docker access and
  signaling; do not log ICE credentials or paste expanded Compose config.
- [Mail](docs/deployment.md#optional-email-after-sign-in) is optional. Use a verified sender, TLS and limited sending privileges. Keep provider credentials out of public endpoints, logs and client configuration. Google Drive export
  is opt-in and sends recording copies to Google under its terms; leave it
  off if recordings must stay on your infrastructure.
