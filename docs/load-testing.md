# Verify a meeting

Use infrastructure and test accounts you control. Never point the scripts at a live class. Signaling, media transfer and intelligibility are separate checks.

## Local integration test

From the repository root, use Node.js 22, npm, Bash and curl. Start with port 3000 free and no provider credentials in the environment. This test starts its own loopback server and initializes its own throwaway data directory. It does not use the Docker demo. Development login codes are returned in API responses. Never print them.

```bash
(cd server && npm ci && npm run build && npm test)
(cd loadtest && npm ci)
node loadtest/session-flow.mjs
(
  set -eu
  unset RESEND_API_KEY SMTP_HOST RECORDINGS_DIR DEBUG
  scratch=$(mktemp -d)
  export DATA_DIR="$scratch" HOST=127.0.0.1 PORT=3000 ANNOUNCED_IP=127.0.0.1 LOG_OTP=1 MEDIA_WORKERS=1
  node server/dist/index.js >/dev/null 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true; rm -rf -- "$scratch"' EXIT
  curl -fsS --retry 12 --retry-delay 1 --retry-connrefused http://127.0.0.1:3000/health
  kill -0 "$pid"
  curl -fsS -H 'Origin: http://127.0.0.1:3000' -H 'X-OpenRoom: 1' -H 'Content-Type: application/json' --data "$(node -p 'JSON.stringify({adminEmail:"review@example.test",name:"CI",password:require("crypto").randomBytes(24).toString("hex"),allowedDomains:["example.test"]})')" http://127.0.0.1:3000/api/admin/setup
  node loadtest/break-flow.mjs
)
```

This checks cookie authentication, recording access, CSRF rejection, session expiry, live revocation even during storage failures, and invalidation of sessions and OTPs on restart, plus guest permissions, break transitions, late joins and transport gates. It does not send camera or microphone media. Server tests also cover the stage, clock recovery and reconnect behavior.

## Browser procedure

1. Follow [the two-window guide](getting-started.md). Verify actual playback in both directions, then revoke and reapprove the guest. For fake inputs, use moving video and sustained audio above the speaking threshold.
2. Repeat with one host and more guest profiles on separate machines. Start with one speaker, then three, then more. Record the client CPU, browser version, transport path, number of publishers and receivers, and sampling interval. Stop if clients saturate.
3. Compare `getStats()` twice for the **same SSRC and stats ID**. Check outbound packet growth and frames encoded; confirm inbound audio energy, samples and decoded frames. New or retired consumers invalidate a simple subtraction of aggregate counters. A play icon alone is not evidence of sound.
4. Pause and resume; verify the roster, zero transports during break, the frozen clock and explicit device restart. Test a reload and a server restart separately.
5. Use the private server endpoint `/debug` only on a trusted test instance. Check ICE, DTLS and producer packet counts. A transport may be `new` until the first producer or consumer exists. Keep raw dumps private.

[Measured results and limitations](distributed-qa.md) · [Test programs](../loadtest/README.md)
