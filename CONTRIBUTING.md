# Contributing to OpenRoom

English and Vietnamese are both welcome. Start with a problem you can reproduce. A short report about a failed first install can be as useful as a patch.

## Before you open a pull request

- Look for an [existing issue](https://github.com/nhhaituhpy-hue/openroom/issues) first. For a change to permissions, storage or signaling, describe the behavior you want before building it.
- Report security problems through the [private channel](SECURITY.md), not a public issue or a pull request.
- Work from a fork of `main`. Keep unrelated formatting out of the change. Do not commit `.env`, `data/`, browser profiles, screenshots containing invite codes or unredacted logs.

## Local checks

Use Node.js 22 and npm on Linux. Native mediasoup workers need a compatible platform; allow the package installation scripts and access to the worker download. Run these commands from the repository root. Each directory has a separate lockfile.

```sh
(cd server && npm ci && npm run build && npm test)
(cd client && npm ci && ./node_modules/.bin/tsc --noEmit && npm run build)
(cd loadtest && npm ci)
docker compose -f compose.demo.yaml config --quiet
```

The server tests import compiled files, so rebuild before running them. For an isolated integration check, follow [the signaling recipe](docs/load-testing.md). To try the packaged app, follow the [local demo](README.md#try-it-on-one-computer). Rebuild the demo after editing source. Use a fresh browser profile to check guest behavior independently of the host login.

## What to include

1. Explain the problem, the change and how to reproduce the result. Include a failing test for a bug when possible.
2. Keep the English and Vietnamese keys together in `client/src/i18n.ts`. Check keyboard use, a narrow screen and both languages. For UI changes, include an anonymized screenshot.
3. For WebRTC changes, verify that a guest cannot publish before approval, that approval does not start capture, and that a remote browser actually decodes audio and video. Include the browser version and distinguish synthetic inputs from physical devices.
4. For persistence changes, cover existing `openroom.json` files and a restart. Never test migrations on a live classroom. Document any operator steps and rollback constraints.
5. Submit a focused pull request against `main`. Describe the checks run and any gaps. A passing build alone cannot establish call quality.

[Project priorities](ROADMAP.md) list useful starting points. Contributors follow the [code of conduct](CODE_OF_CONDUCT.md). Contributions are made under the [MIT license](LICENSE).
