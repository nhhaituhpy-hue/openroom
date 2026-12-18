# Security policy

## Report privately

Use [GitHub private vulnerability reporting](https://github.com/nhhaituhpy-hue/openroom/security/advisories/new). Do not open a public issue for a suspected vulnerability. Include the affected commit, deployment type, impact and minimal steps using your own disposable room. Remove real participant details, links, access tokens, OTPs and private keys. Do not test systems you do not own or have permission to assess.

Security fixes target `main`. There are no maintained backport branches or guaranteed response times. The maintainer will assess the report privately and coordinate disclosure with the reporter. For ordinary configuration questions, see [support](SUPPORT.md).

## Operator checklist

- Restrict first setup to the administrator. The first valid setup request initializes the instance. Do not expose an unconfigured server.
- Never run the local demo in a shared environment. `LOG_OTP=1` or `DEBUG=1` can return login codes in API responses as well as log them. Keep both unset for a shared instance. Recreate containers after changing environment variables.
- Serve the web application over HTTPS. Keep the Node HTTP port and `/debug` private. Restrict and rotate logs: they may include addresses, display names, room identifiers and invite codes.
- An invite is sufficient for guest access; display names do not verify identity. Restrict the host domain list. An allowed domain includes subdomains. Do not use `*` unless you intend to allow any email domain.
- Protect `.env`, `data/`, backups and browser sessions. The JSON store can contain login credentials, OTPs, email API keys and Google credentials. Use one writer and encrypted backups. Restrict access to the host and Docker daemon.
- WebRTC transport encryption terminates at the SFU. This is not participant-to-participant end-to-end encryption. Get consent before recording and set a retention policy for local and exported copies.
