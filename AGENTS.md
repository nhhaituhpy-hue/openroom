# Working on OpenRoom

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) first. The client, server and test clients are separate npm packages. Use Node 22 and the lockfiles. Do not introduce a framework for a small UI change.
- Verify server changes with `cd server && npm ci && npm run build && npm test`. Verify the client with `cd client && npm ci && ./node_modules/.bin/tsc --noEmit && npm run build`. Run shell commands from the repository root in separate shells. The integration recipe in `docs/load-testing.md` requires a disposable server.
- Keep access checks server-side. Require a room owner, administrator or active manager of the room’s own department (ordinary rooms only) to join as host. A grant enables controls, never capture. Breaks must prevent new media and release existing transports. Do not count disconnected time as active time.
- Preserve existing stored state. Never read or include real `.env` files, tokens, recordings, participant data or raw browser profiles in a patch or report. Use fixtures and loopback only.
- For a review, list concrete regressions with file references and how to reproduce them. For release notes, separate measured results from estimates and pending work. Do not publish releases, send email or deploy without explicit maintainer authorization.
