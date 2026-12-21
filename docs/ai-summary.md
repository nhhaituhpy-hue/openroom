# OpenAI API: lesson recaps and meeting minutes

[Tiếng Việt](ai-summary.vi.md) · [Install](install.md) · [Recordings](recording.md) · [Project examples](https://nhhaituhpy-hue.github.io/openroom/?lang=en#ai-summaries)

An administrator can turn **one saved recording session** into a private draft, not a transcript or an official record. The feature is off by default. No OpenAI account is required for ordinary calls, recording, playback or the MCP scheduler. An OpenRoom agent key is **not** an OpenAI key.

## Enable on a self-hosted server

1. Install or upgrade both client and server. The server Docker image includes **FFmpeg**. If running Node directly, install a maintained FFmpeg with WebM/Opus and PCM support on the server and check `ffmpeg -version` as its runtime user. Allow outbound HTTPS to `api.openai.com` for this optional feature. No additional inbound port is needed.
2. Use a dedicated [OpenAI API project key](https://platform.openai.com/api-keys) with access to audio transcription and responses. Check [API pricing](https://openai.com/api/pricing/) and set project spending alerts. Audio and language model usage are billed separately. The per-session duration limit is **not** a monetary cap.
3. Sign in to `/admin` over HTTPS (or loopback for a local trial). Open the OpenAI settings, enter the key, choose the output language and summary model, set the maximum minutes and enable the feature. Save. You don't need SSH or an environment variable. The key is never shown again. Saving validates the format locally; it does not check credit or model availability and makes no OpenAI request.
4. Transcription uses `gpt-transcribe`. Choose `gpt-5.4-mini` (default) or `gpt-5.5` for summaries. The default limit is 120 minutes; allowed range: 1–480. Each job covers at most 480 parts, each up to ten minutes of decoded audio. Normal recorder parts are much shorter. Limits and account availability can change.

## Create and review a draft

1. Obtain permission for **recording and separate third-party AI processing** from everyone concerned, including any required guardian or institutional approval. If permission is missing, don't send the recording. The confirmation is an administrator's declaration, not automatic collection of participant consent.
2. Stop recording, wait for uploads and check that all parts are present and audible in the **Recording library**. Select the summary action on that session. A new recording after a break is separate, even in the same room. Legacy files without grouping metadata stand alone. A missing final upload may be undetectable. Protected meetings disable the built-in recorder.
3. Choose **Lesson** for concepts, examples and homework, or **Meeting** for discussion, decisions, action owners and deadlines. Choose English or Vietnamese, review the scope and costs, confirm permission and start. One job runs at a time on a server. You may close the dialog and reopen it to check progress. Keep your admin session active. Cancelling stops further work but cannot undo requests already sent or charges incurred.
4. Compare the draft to the recording, especially names, figures, assignments and dates. The audio is a mix, not a speaker roster. Inaudible speech, unrecorded participants, chat, text on slides and periods outside recording cannot be recovered. The model can make mistakes. Copy or download the draft as Markdown only after review. Regenerating or retrying may incur the full cost again.
5. Delete the summary separately to keep the recording. Disabling AI or removing the key does not erase previous drafts. Removing a draft does not remove files you exported, backups or any data retained by a provider.

Using **Remove library entry** or **Delete permanently** on even one part permanently deletes the saved AI summary for the **entire recording session**. Copy the summary or download it as Markdown before confirming. **Delete server copy** keeps the summary because it verifies the Drive copy and retains the library entry. Adding a part also invalidates the previous summary.

## Data flow and retention

The server reads the local file first, or a verified accessible Google Drive copy, in recording order. FFmpeg produces mono audio. OpenRoom sends that audio to [Audio Transcriptions](https://developers.openai.com/api/docs/guides/speech-to-text) and sends the resulting text to the [Responses API](https://developers.openai.com/api/docs/guides/text) with `store: false`. Long sessions may require intermediate summaries. The integration sends no video, chat, Drive links, guest list or invitation metadata. Speech can itself contain personal information. OpenAI's [data controls](https://developers.openai.com/api/docs/guides/your-data) still apply; `store: false` does not promise zero retention.

OpenRoom does not save the raw transcript or intermediate audio. The final notes and job state are private server data under `DATA_DIR/summaries/`, not a public schedule or MCP resource. Treat them as sensitive. Delete when no longer needed; deleting attendance history is not a recording or summary purge. Protect backups, including `ai-settings.vault` and its separate `ai-settings.key` (both in `DATA_DIR`). Anyone with both files and the installation data may recover the credential. Revoke it at OpenAI if exposed. Removing it from OpenRoom is not provider revocation.

## Troubleshooting and verification

- **No audio / unreadable file:** play each part, check FFmpeg, disk and Drive access. Do not merge unrelated sessions to fill a gap.
- **Unauthorized / quota / unavailable:** check API project permissions, model access and billing. For a network timeout, a server restart or an expired session, reopen the job and check usage before explicitly retrying. No automatic paid retry.
- **Recording or settings changed:** reload, inspect the new scope and confirm again. A failed job must not be treated as complete notes.
- [Provider adapter](../server/src/openaiSummary.ts) · [HTTP integration test](../server/test/summary-api.mjs). To reproduce with Node 22 and FFmpeg: from `server/`, run `npm ci`, `npm run build`, then `node --test test/ai-settings.mjs test/summary-api.mjs test/openai-summary.mjs test/summary-audio.mjs test/summary-jobs.mjs`. The suite uses disposable data and an intercepted provider boundary, not a paid key. It verifies the mechanics, not recognition accuracy. For an optional live check, use a short, authorized test recording, compare the draft with what was said, check billing and remove test data.
