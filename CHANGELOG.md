# Change history

## v1.0.0-beta.1

- Reduced audio source changes when microphones compete at almost equal levels. This does not resolve every audio gap under load. See [the ongoing investigation](https://github.com/nhhaituhpy-hue/openroom/issues/2).
- Replaced the static 500-person claim on the join screen with the guest access rule. Test capacity on your own network.
- Added a bilingual workshop page and a [short, captioned local demo](site/walkthrough.mp4).

- Added a loopback-only Docker Compose trial, English and Vietnamese setup instructions, and a report on a 31-browser media test.
- Added contributor and security guidance and automated build, clock and signaling checks.

## Earlier changes on main

These are source milestones, not tagged releases.

- [573e733](https://github.com/nhhaituhpy-hue/openroom/commit/573e73320204a5fd9c76ac9054bcf46f02415f20): host-controlled breaks, active meeting time across restarts, independent WebM parts and explicit capture after approval.
- [46d958e](https://github.com/nhhaituhpy-hue/openroom/commit/46d958ed8a1ea5c56f311c8dfb9cbef54154b3ac): speaker stage, participant roster and hand-raise notifications.
