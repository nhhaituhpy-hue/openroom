# Live TinyASR Captions & Text-Only Summary API Gateway

OpenRoom supports optional, client-side live speech recognition using Telegram's **TinyASR** (WebAssembly, Apache-2.0) paired with a text-only **Summary API Gateway** (`POST {SUMMARY_GW_URL}/chat/completions`).

- **Zero server ASR CPU**: approved speakers run single-threaded TinyASR SIMD128 WASM in a Web Worker inside their own browser; listeners download **0 MB**.
- **Zero audio sent to external AI**: only recognized UTF-8 caption text is broadcast in the room and kept in an ephemeral in-memory buffer. The Summary API Gateway only receives formatted speaker-attributed text when a host explicitly requests a summary.
- **No `COOP`/`COEP` headers required**: single-threaded SIMD128 avoids `SharedArrayBuffer`, keeping OIDC and Google Drive popups compatible.
- **Separate from OpenAI recording summaries**: existing `ai-settings.vault` / `/api/admin/ai` recording summaries remain unchanged.

## 1. Self-host TinyASR WASM & language models

Fetch the upstream WASM binaries and quantized INT4 language packs into `client/public/asr/` (gitignored):

```sh
node scripts/fetch-tinyasr-assets.mjs --packs vi,en,ja,ko,zh
```

Supported pack codes: `vi`, `en`, `ru`, `uk`, `ja`, `ko`, `zh`, `fr`, `de`, `es`, `it`, `pt`, `th`, `lo`, `id`, `ms`. The script writes `client/public/asr/manifest.json` with SHA-256 digests and skips unchanged files on repeat runs (`--force` re-downloads).

- **Nginx caching** ([`client/nginx.conf`](../client/nginx.conf)): `/asr/manifest.json` uses `Cache-Control: no-cache`; `/asr/*` disables gzip and sets `public, max-age=31536000, immutable`.
- **Docker**: populate `client/public/asr/` before building the client image, or mount the folder read-only at `/usr/share/nginx/html/asr`.

## 2. Configure the Summary API Gateway

Set the base URL in the server environment (`.env`) — **not** in the browser `/admin` form, to prevent SSRF:

```sh
SUMMARY_GW_URL=https://gw.example.org/v1
# Optional; defaults to authorization (sends "Bearer <key>").
# For custom headers like x-api-key, the raw key is sent.
SUMMARY_GW_AUTH_HEADER=authorization
```

Validation rules ([`server/src/config.ts`](../server/src/config.ts)):
- Only `https://` URLs are allowed (except `http://` strictly on `localhost`, `127.0.0.1`, or `[::1]`).
- Credentials, query strings, and fragments in `SUMMARY_GW_URL` are rejected.

Then sign in to `/admin`, open **Meeting summary API gateway (live captions)**, enter the API key and model name (e.g. `gpt-4o-mini` or a gateway route alias), choose the default language, enable it, and save. The key is encrypted at rest in `DATA_DIR/summary-gw.vault` with `DATA_DIR/summary-gw.key` (AES-256-GCM) and never sent back to the browser.

## 3. Room behavior & privacy guarantees

- **No auto-capture**: opening the Captions panel, picking a language, or checking **Share live captions from my mic (TinyASR)** never calls `getUserMedia()`. TinyASR attaches strictly to the speaker's existing active microphone track.
- **Server-side enforcement**:
  - Only hosts and approved guests with an active mic producer (or within a 2-second grace window after muting so the final sentence flushes) may emit `caption:partial` or `caption:commit`.
  - Messages are sanitized (control/bidi characters stripped, length capped at 300 partial / 500 commit) and rate-limited (partial 1/200ms; commit 30/60s).
  - Breaks (`meeting:pause`) emit `caption:clear` and reject further captions.
  - E2EE rooms disable captions (`captionsAllowed: false`) and reject both caption socket events and `POST /api/rooms/:roomId/summary` (`409 disabled`).
- **Ephemeral retention**: committed lines live only in server RAM (bounded to 2,000 entries / 300,000 characters per room) and are cleared when the room closes or when the host clicks **Clear transcript** (`DELETE /api/rooms/:roomId/transcript`).
- **Prompt-injection & key-leak guards**: `summarizeTranscript` treats all transcript text as untrusted data, disables redirects (`redirect: 'error'`), caps responses at 1 MiB / 16,000 chars, rejects responses echoing the API key, never retries paid calls automatically, and batches long transcripts chronologically at 48,000 characters.

## 4. Browser-local multilingual caption translation (0 tokens)

Every participant (hosts and listen-only guests) can translate incoming live captions into their preferred reading language directly in the browser via the W3C / Chrome Built-in AI **`Translator` API** (`client/src/browser-translator.ts`):

- **Zero API tokens & zero server CPU**: translation runs strictly on-device (`self.Translator`), with zero network calls to OpenRoom or external LLM providers. Tokens are only consumed when a host explicitly requests a final meeting summary via the Summary API Gateway.
- **Browser support & graceful fallback**: works on Chrome 138+, Edge 148+, and Chrome Android 161+. On unsupported browsers (e.g. Firefox or Safari), the selector disables cleanly with an informational note while original live captions continue to work unchanged.
- **Non-destructive display**: committed lines (`caption:commit`) are translated sequentially on the main thread and rendered **below** the original spoken caption in both the stage overlay and `#transcript-panel`. Original captions are never overwritten or lost on failure, and the Summary API Gateway continues to summarize the original room transcript.
- **User-gesture pack download**: if a speaker switches to a language whose translation pack is `'downloadable'` when no user gesture is active, an inline **Download pack (`source → target`)** button appears so the participant can grant download activation with one click.

## 5. Verification

```sh
(cd server && npm ci && npm run build && node --test test/summary-gateway.mjs test/live-captions.mjs)
(cd client && npm ci && ./node_modules/.bin/tsc --noEmit && npm run build && node --test test/tinyasr.mjs test/browser-translator.mjs)
```

For a local end-to-end check, start a loopback OpenAI-compatible mock server on `http://127.0.0.1:<port>/v1/chat/completions`, set `SUMMARY_GW_URL=http://127.0.0.1:<port>/v1`, run `node scripts/fetch-tinyasr-assets.mjs --packs vi,en`, and configure the gateway in `/admin`.
