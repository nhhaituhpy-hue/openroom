# OpenRoom test programs

Start with [the isolated integration recipe](../docs/load-testing.md). Install this package with `npm ci` from `loadtest/`. Use only disposable rooms you control.

| Program | Purpose and prerequisites |
| --- | --- |
| `break-flow.mjs` | Starts a meeting on an already initialized **test server** at `127.0.0.1:3000`. Requires local debug OTP and `review@example.test` as admin. |
| `auth-flow.mjs` | Checks host and guest access. Supply `URL`, `ROOMID`, `INVITE` and `TOKEN` from an isolated fixture in the process environment. Keep tokens out of shell history and logs. |
| `classroom-sim.mjs` | Drives an existing browser via CDP and creates camera guests and socket-only listeners. Read the header for options. Keep CDP and the control endpoint on loopback. Granting a hand does not activate devices. |
| `record-rollover.mjs` | Verifies recording rotation against an isolated simulator. See [recording test prerequisites](../docs/long-sessions.md#verification). |
| `signaling-load.mjs` | Legacy room-ID-only client. It predates invite-based guest admission and is not a valid current capacity benchmark. |

The simulator does not reproduce the [distributed browser run](../docs/distributed-qa.md) on its own. In particular, a socket listener does not decode media.
