# Breaks in a multi-day room

Keep the same invite. Use **Take a break**, not Delete, for lunch or an overnight pause. The return time is an instant shown in each browser’s timezone, not an instruction to open the microphone. Only a signed-in host can resume. Hosts must sign in again if their login expires. Joining or resuming does not grant camera/mic consent.

A room clock starts with the first host and stops when the last host leaves. A host returning within five minutes continues the same sitting, excluding the disconnected interval. An explicit resume always begins a new sitting. The total is cumulative across sittings. The last 100 sitting boundaries are kept; existing join history is preserved. Legacy meetings have no reliable historic active duration; it is not estimated from room creation. This is not a verified attendance ledger.

Break transitions use the existing single-server, atomic JSON store before broadcast. Active clocks are checkpointed every 30 seconds. An abrupt failure may lose the last interval. Mount DATA_DIR persistently. No second node may write to the same file. During a break the server releases the media transports but leaves chat and the roster connected. Chat is not archived and only the most recent 300 lines stay in the page. Guest permissions and queued hands are not restored for a new connection.

Recording is browser-side. Independent numbered WebM parts rotate after about 120 seconds or 12 MiB (checked on data events). Leaving, disconnecting or pausing ends recording; restart it manually. Wait for confirmation before closing the tab. An unconfirmed upload offers a local copy while the tab is open. A killed/sleeping browser may lose an unfinished part. Monitor free space: uploads are refused below 512 MiB free, not automatically deleted. Keep the proxy upload limit at least 32 MiB. If enabled, Drive exports individual files.

## Verification
- server: `npm run build && npm test` in a clean checkout.
- `node loadtest/break-flow.mjs` only against an isolated loopback dev server on port 3000, with LOG_OTP=1, no email provider and review@example.test authorized.
- `node loadtest/record-rollover.mjs` only against the QA simulator with CONTROL_PORT=9440 and an admin test host. Start the Vite dev client with VITE_REVIEW_PART_MS=5000 for this accelerated check. This is ignored in production builds. Test with an empty microphone mix as well as active speakers.
