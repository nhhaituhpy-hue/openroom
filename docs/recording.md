# Recording, analytics & cloud storage

OpenRoom tracks every meeting, lets hosts record sessions, and can export
recordings to Google Drive.

## Session tracking (theo dõi)

Every room you create is recorded as a **meeting session**: when it started,
who joined (and when), the peak number of simultaneous participants, total
joins, and the distinct participant names. This powers the admin dashboard's
**Statistics** and **Session history** views.

- The tracking is automatic — nothing to configure.
- Events are persisted in `data/openroom.json` (mounted as a volume).

## Recording (ghi hình)

The **host** can record a meeting directly from the meeting screen:

1. Join as host.
2. Click **● Record** in the control bar.
3. Click **■ Stop** when done.

The client composites every video tile into a grid + mixes all audio, encodes
it as WebM (VP9/Opus), and uploads it to the server. Recordings land in
`data/recordings/` and appear in the admin **Recordings** section, where you
can **download** or **delete** them.

> Recordings are saved on the server's disk — size them into your
> capacity planning (a 1-hour, 6-tile WebM is roughly 100–300 MB).

## Google Drive export

Recordings can be **automatically uploaded to Google Drive** via a service
account (no per-user OAuth). Set it up once in `/admin` → Config → Edit:

1. In Google Cloud Console, enable the **Google Drive API**, then create a
   **Service Account** and download its **JSON key**.
2. Create (or pick) a folder in Drive and **share it with the service
   account's email** (Editor). Copy the **folder ID** (the last part of the
   folder's URL).
3. In `/admin` → Config → Edit, paste the **folder ID** and the full **service
   account JSON** → Save.

From then on, every recording is also copied to that Drive folder (the file's
Drive ID is shown with a `Drive ✓` badge). If the export fails, the recording
is still kept on the server and the failure is logged — exports are
best-effort.

> **OneDrive**: the upload path is a single module (`server/src/drive.ts`);
> adding a Microsoft Graph provider there is straightforward if you need it.

## Analytics (thống kê)

The admin **Statistics** section shows:

- **Total sessions**, **total joins**, and **total meeting minutes**.
- A daily chart of sessions (blue) and joins (purple) for the last 14 days.

The underlying endpoint is `GET /api/admin/analytics?days=N` (1–90 days).