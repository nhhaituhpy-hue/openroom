# Recording and storage

## Record a session

[Protected meetings](e2ee.md) disable the built-in recorder and therefore its automatic upload and Drive export. For normal meetings, enabling Drive sends copies outside your infrastructure to Google under its terms.

Ask for consent first. In a browser that supports MediaRecorder with WebM, a host can select **Record**, then **Stop**. Keep the tab open until saving finishes. A break, disconnect or departure ends recording. After a break, restart it explicitly.

The host browser composites available video and mixes its microphone with the remote audio tracks it receives. This is not a separate capture of every participant. The recorder prefers VP8 and Opus. It makes independently playable, numbered WebM parts at roughly two minutes or 12 MiB, whichever comes first. Browser scheduling can change the exact boundaries.

The server stores parts under `data/recordings/` by default. Only admins can list, download or delete saved parts via the API. Uploads and downloads use the [browser session](auth.md); stop and save before signing out. Low disk space, a slow upload, or a closed browser can interrupt a run. If the page offers a local file, download it before leaving. An unconfirmed response does not prove the server failed to store that part. Check before retrying. See [long sessions](long-sessions.md).

## Consent, history and downloads

Before **Record**, obtain consent for audio, video and shared screens. The host must confirm this before the built-in recorder starts. The server announces recording to everyone, including listeners and late arrivals. The banner stays visible until the last recorder stops, disconnects or takes a break. Stop and check consent with newcomers. If you disagree, ask the host to stop or leave. This is a notice, not individual consent collection or detection of external recording tools. Upgrade both server and client and reload old tabs before recording: old clients cannot reliably display or send notices.

In **/admin → Privacy and retention**:

- **Keep for (days)** accepts whole days from 1 to 3650. `0` (default, including upgrades) disables expiry. Saving applies the policy immediately; the server also checks at startup and hourly. One day is 24 hours. Shortening retention can permanently erase data.
- Attendance events, names, past clock intervals and download requests expire by timestamp. Names are rebuilt from retained joins in the bounded event log. Room-level totals are not a sliding window: they expire together after closure or inactivity (last creation, attendance, break or clock interval). A running clock remains active. A long break can lose history without resuming the class.
- **Delete history** → confirm once to erase all stored meeting reports, attendance, analytics and download logs now. Reusable rooms and invites, running and paused clocks, configuration, login sessions and recording files remain. A new join starts a fresh report. This is not a factory reset. Delete files separately under **Recordings**. Rotate server, proxy and container logs separately; manage backups, local files and Drive copies independently.
- **Recording download requests** lists the authenticated admin email, recording ID and time, newest first. The file name is shown while available. The server commits each authorized local download request before streaming; if the audit cannot be saved, no bytes are served. Interrupted transfers may appear. The log cannot prove a browser saved a file, track exported copies or distinguish users of a shared account. It is not tamper-proof. Set retention to limit store growth.

Admin bearer only: `GET /api/admin/privacy` returns `retentionDays` and `downloads`; `PUT` accepts `{"retentionDays":30}`; `DELETE` purges metadata without changing the policy. After an uncertain response refresh before retrying. No migration command is needed. Protect a backup before upgrading. Older versions may discard the policy/audit and misreport cleared rooms; rolling back cannot recover deleted data.

Tests after a server build: `(cd server && npm test)` and, with the loadtest lockfile installed, `node loadtest/privacy-flow.mjs` (temporary store, loopback, signaling only). In separate browser profiles cancel and confirm recording, check a late listener and stop, then download a part and verify its audit row. Cancel deletion before testing confirmation with disposable data only.

## Đồng ý ghi hình, lịch sử và lượt tải

Trước khi **Ghi hình**, chủ phòng phải xin phép mọi người về việc ghi âm, ghi hình và ghi màn hình chia sẻ rồi xác nhận. Mọi người, kể cả người chỉ nghe và người vào sau, đều thấy thông báo cho tới khi người ghi cuối cùng dừng, mất kết nối hoặc phòng tạm nghỉ. Hãy dừng để hỏi ý kiến người mới vào. Nếu không đồng ý, hãy yêu cầu dừng hoặc rời phòng. Thông báo không thu thập sự đồng ý của từng người và không phát hiện công cụ ghi bên ngoài. Cập nhật cả máy chủ và ứng dụng, tải lại các thẻ trình duyệt cũ trước khi ghi.

Trong **/admin → Quyền riêng tư và lưu trữ**:

- **Thời gian lưu (ngày)**: nhập số nguyên từ 1 đến 3650, mỗi ngày là 24 giờ. `0` tắt tự động xóa (mặc định cả khi nâng cấp). Máy chủ áp dụng ngay khi lưu, khi khởi động và mỗi giờ. Rút ngắn thời gian lưu có thể xóa dữ liệu vĩnh viễn.
- Nhật ký tham dự, tên, các khoảng thời gian đã qua và yêu cầu tải xuống hết hạn theo dấu thời gian. Danh sách tên lấy từ các lượt vào còn lưu. Thống kê tổng của phòng hết hạn cùng lúc, tính từ khi đóng phòng hoặc lần hoạt động cuối (tạo phòng, ra/vào, nghỉ hoặc ghi nhận thời gian), không phải thống kê cuốn chiếu. Đồng hồ đang chạy vẫn hoạt động. Xóa lịch sử trong kỳ nghỉ dài không tự mở lại lớp.
- **Xóa lịch sử** và xác nhận một lần để xóa toàn bộ lịch sử họp, dữ liệu tham dự, thống kê và nhật ký tải xuống. Phòng, mã mời, đồng hồ đang chạy hoặc tạm nghỉ, cấu hình, phiên đăng nhập và tệp ghi hình vẫn còn. Lượt vào mới bắt đầu báo cáo mới. Xóa tệp riêng trong mục bản ghi. Quản lý riêng nhật ký máy chủ, proxy, container, bản sao lưu, tệp đã tải và bản sao trên Drive.
- **Yêu cầu tải bản ghi** hiển thị email quản trị viên đã xác thực, mã bản ghi, thời gian và tên tệp nếu còn. Máy chủ phải lưu nhật ký trước khi gửi tệp. Lượt tải bị ngắt vẫn có thể xuất hiện. Nhật ký không chứng minh đã lưu tệp, không theo dõi bản sao bên ngoài, không phân biệt người dùng chung tài khoản và không chống sửa đổi. Đặt thời gian lưu để giới hạn dung lượng.

Chỉ quản trị viên được dùng `GET`, `PUT` và `DELETE /api/admin/privacy` như mô tả trên. Nếu chưa rõ kết quả, tải lại trang trước khi thử lại. Không cần chạy lệnh chuyển đổi. Bảo vệ bản sao lưu trước khi nâng cấp. Phiên bản cũ có thể bỏ mất chính sách và nhật ký hoặc báo cáo sai; hạ phiên bản không khôi phục dữ liệu đã xóa.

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

`GET /api/admin/analytics?days=N` groups rooms by their creation date (or first join after a history reset), not the date of each later visit. A room can have multiple sittings. Active minutes exclude breaks and time without a host. Total joins include reconnects. Display names are not verified identities; the bounded event history is not an attendance register.
