# Recording and storage

## Record a session

[Protected meetings](e2ee.md) disable the built-in recorder and therefore its automatic upload and Drive export. For normal meetings, enabling Drive sends copies outside your infrastructure to Google under its terms.

Ask for consent first. In a browser that supports MediaRecorder with WebM, a host can select **Record**, then **Stop**. Keep the tab open until saving finishes. A break, disconnect or departure ends recording. After a break, restart it explicitly.

The host browser composites available video and mixes its microphone with the remote audio tracks it receives. This is not a separate capture of every participant. The recorder prefers VP8 and Opus. It makes independently playable, numbered WebM parts at roughly two minutes or 12 MiB, whichever comes first. Browser scheduling can change the exact boundaries.

The server stores parts under `data/recordings/` by default. Only admins can list, download or delete saved parts via the API. Uploads and downloads use the [browser session](auth.md); stop and save before signing out. Low disk space, a slow upload, or a closed browser can interrupt a run. If the page offers a local file, download it before leaving. An unconfirmed response does not prove the server failed to store that part. Check before retrying. See [long sessions](long-sessions.md).

## Google Drive export

Recordings can be **automatically uploaded to Google Drive**. Two ways, in
order of preference:

### Option 1 — OAuth (recommended, no Google expertise needed)

The `/admin` page has a built-in **step-by-step guide** (Config → Edit →
"Connect Google Drive"). In short:

1. Open `console.cloud.google.com`, sign in with the Google account that
   should hold the recordings, create a project and enable the **Google Drive
   API**.
2. Create an **OAuth client ID** (Web application) and add the redirect URI
   shown in `/admin` (`https://your-server/api/drive/oauth-callback`).
3. Set `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET` and `DRIVE_VAULT_KEY` in the server environment. Use a unique random 32-byte key encoded as 64 hex characters, provisioned through a secret manager. Recreate the server, sign in again and select **Connect Google Drive**. Approve within ten minutes.

The refresh token lives in `DATA_DIR/drive.vault` (AES-256-GCM, mode `0600`), not in JSON. Back up the key separately. A missing or incorrect key with an existing vault blocks export, including fallback. Restore the key or reconnect with a new key. **Disconnect OAuth** deletes the local vault; revoke access at Google too. A configured service account takes over after disconnection. To disable all exports, clear the folder ID or remove the service account as well.

Recordings then land in **that Google account's own Drive** — no service
account, no folder sharing. The whole flow is a "Connect" button + a Google
login for the end user.

### Option 2 — Service account (advanced/automation)

Server-to-server; recordings go to a shared folder:

1. In Google Cloud Console, enable the **Google Drive API**, create a
   **Service Account** and download its **JSON key**.
2. Create (or pick) a folder in Drive and **share it with the service
   account's email** (Editor). Copy the **folder ID**.
3. Set `DRIVE_SERVICE_ACCOUNT` to the compact, single-line service account JSON in the server environment (preserve escaped newlines in the private key). Recreate the server. In `/admin` → Config → Edit, enter only the **folder ID** and save.

A configured export is attempted separately for each part. Check both the Drive badge and the destination account; permissions and quotas can prevent export. A failed export does not delete the local file. Deleting the local copy does not remove a Drive copy. Credentials and refresh tokens need the same protection as recordings.

## What the statistics mean

`GET /api/admin/analytics?days=N` groups rooms by their creation date, not the date of each later visit. A room can have multiple sittings. Active minutes exclude breaks and time without a host. Total joins include reconnects. Display names are not verified identities; the bounded event history is not an attendance register.
