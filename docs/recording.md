# Recording and storage

[Recording warnings](usage.md#record) · [Cảnh báo khi ghi](usage.vi.md#record) · [Library controls](usage.md#library) · [Thao tác với bản ghi](usage.vi.md#library)

## Record a session

[Protected meetings](e2ee.md) disable the built-in recorder and therefore its automatic upload and Drive export. For normal meetings, enabling Drive sends copies outside your infrastructure to Google under its terms.

Ask for consent first. In a browser that supports MediaRecorder with WebM, a host can select **Record**, then **Stop**. Keep the tab open until saving finishes. A break, disconnect or departure ends recording. After a break, restart it explicitly.

The host browser composites available video and mixes its microphone with the remote audio tracks it receives. This is not a separate capture of every participant. The recorder prefers VP8 and Opus. It makes independently playable, numbered WebM parts at roughly two minutes or 12 MiB, whichever comes first. Browser scheduling can change the exact boundaries.

The server stores parts under `data/recordings/` by default. Only admins can list, download or delete saved parts via the API. Uploads and downloads use the [browser session](auth.md); stop and save before signing out. Low disk space, a slow upload, or a closed browser can interrupt a run. If the page offers a local file, download it before leaving. An unconfirmed response does not prove the server failed to store that part. Check before retrying. The recorder lists each part as sending, saved on server, no answer yet or refused by the server; that list covers server storage only, not Drive export.

A retried part keeps its identity: recorder account, room, recording session and part number. Sending the same bytes again returns the part already stored, with its original id, and creates no second file, library row or Drive job. Sending different bytes for the same identity is refused with a conflict (`409`) and leaves the stored part untouched. Rows written before part identities existed are never merged, and two hosts recording in the same room keep separate parts. A part that was not confirmed stays in the tab with **Send again**; resending repeats the same request, so an already stored part comes back as a duplicate rather than a copy, and nothing is resent automatically. See [long sessions](long-sessions.md).

## Consent, history and downloads

Before **Record**, obtain consent for audio, video and shared screens. The host must confirm this before the built-in recorder starts. The server announces recording to everyone, including listeners and late arrivals. The banner stays visible until the last recorder stops, disconnects or takes a break. Stop and check consent with newcomers. If you disagree, ask the host to stop or leave. This is a notice, not individual consent collection or detection of external recording tools. Upgrade both server and client and reload old tabs before recording: old clients cannot reliably display or send notices.

In **/admin → Privacy and retention**:

- **Keep for (days)** accepts whole days from 1 to 3650. `0` (default, including upgrades) disables expiry. Saving applies the policy immediately; the server also checks at startup and hourly. One day is 24 hours. Shortening retention can permanently erase data.
- Attendance events, names, past clock intervals and download requests expire by timestamp. Names are rebuilt from retained joins in the bounded event log. Room-level totals are not a sliding window: they expire together after closure or inactivity (last creation, attendance, break or clock interval). A running clock remains active. A long break can lose history without resuming the class.
- **Delete history** → confirm once to erase all stored meeting reports, attendance, analytics and download logs now. Reusable rooms and invites, running and paused clocks, configuration, login sessions and recording files remain. A new join starts a fresh report. This is not a factory reset. Delete files separately under **Recordings**. Rotate server, proxy and container logs separately; manage backups, local files and Drive copies independently.
- **Recording download requests** lists the authenticated admin email, recording ID and time, newest first. The file name is shown while available. The server commits each authorized local download request before streaming; if the audit cannot be saved, no bytes are served. Interrupted transfers may appear. The log cannot prove a browser saved a file, track exported copies or distinguish users of a shared account. It is not tamper-proof. Set retention to limit store growth.

Administrator session only: `GET /api/admin/privacy` returns `retentionDays` and `downloads`; `PUT` accepts `{"retentionDays":30}`; `DELETE` purges metadata without changing the policy. After an uncertain response refresh before retrying. No migration command is needed. Protect a backup before upgrading. Older versions may discard the policy/audit and misreport cleared rooms; rolling back cannot recover deleted data.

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

Use **Admin → Google Drive · Recording storage** on your own HTTPS site. This saves Drive settings independently of sign-in domains and email. You do not need SSH, a server restart or a new OpenRoom session. Choose one method. Do not paste credentials into chat, a support ticket or a screenshot.

### Google sign-in (OAuth)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, enable Google Drive API, configure the consent screen and create an OAuth client of type **Web application**.
2. Use **Copy URI** in `/admin` and add that exact URL as an authorized redirect URI. The callback is `/api/drive/oauth-callback` on your own origin. For development, use localhost.
3. Enter **Client ID** and **Client Secret**, then **Save Drive settings**. OpenRoom validates the format, not the credentials. Select **Connect Google Drive** and approve access at Google within ten minutes. The folder setting for service accounts does not affect this mode.
4. To change a connected OAuth client, disconnect it first. Disconnect removes the local refresh token, not existing files; revoke the grant at Google as well. If your server has a legacy service account and a folder configured, disconnecting legacy OAuth reactivates that account. Check the destination before recording again.

### OAuth recording folders

Open **Admin → Google Drive** with OAuth connected. The first new export creates an **OpenRoom** folder in My Drive if the application has not created one yet. You can also initialize the folder from Admin. Use the folder controls to open it, create another folder or select a writable folder without disconnecting. The name shown is the last saved name; the folder ID identifies the destination. Files already exported are not moved.

- OpenRoom keeps the limited `drive.file` scope. Only folders accessible to this app are available. A link is not a grant of access. Check inherited sharing before choosing a folder. OpenRoom does not change Google permissions or silently adopt an unrelated folder just because it is called “OpenRoom”.
- Each new OAuth part goes under **chosen folder / YYYY-MM-DD / room name**. The day is the local date in the recording browser **when that part starts** (UTC receipt day for old clients). Midnight alone does not split a part. Rooms with identical names on the same day share a subfolder. Names are labels, not access boundaries. Slashes are replaced with a division slash. The service-account method continues to use its configured folder directly.
- If the selected destination cannot be used, the local part stays on the server. OpenRoom does not retry into My Drive or another account. A local save confirmation does not confirm a Google upload; check each part’s Drive badge and the actual destination. A request already sent to Google can still complete after you change the folder.
- Back up `drive-folder.vault` if present alongside the environment-managed OAuth token and its original key. Portal folder selection is kept in the encrypted portal vault. Old tabs must reload after a change.

### Service account

Allow the service account to write to the target folder in a shared drive. Select **Service account** and paste the complete JSON key and just the folder ID, not its URL. Saving enables export of future recordings. To change only the folder, leave the JSON field blank. Check an actual upload to confirm write access and quota. **Turn off export** removes the portal credentials and saves an explicit off setting; it does not delete files in Drive.

### Upgrades and backups

Existing `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_VAULT_KEY`, `drive.vault` and `DRIVE_SERVICE_ACCOUNT` keep working until you save a portal override. A folder-only change to a server-managed account does not copy its key. A portal selection takes priority over older environment settings, including when explicitly off. Do not remove the override file to disable exports.

Portal credentials and OAuth authorization are stored in `DATA_DIR/drive-settings.vault` (AES-256-GCM, mode `0600`), not in `openroom.json`. If there is no operator-provided `DRIVE_VAULT_KEY` (32 random bytes as 64 hex characters), the first portal save creates `DATA_DIR/drive-settings.key` (`0600`). Preserve the original matching key, including on upgrades. Do not switch key sources or replace the key while the vault exists. A damaged or incorrectly keyed vault blocks exports instead of selecting another destination. Keep the data volume private and backups independently encrypted: a local key and vault may share the same volume.

### Tiếng Việt · Lưu bản ghi lên Google Drive

Mở **Quản trị → Google Drive · Lưu bản ghi**. Với OAuth, tạo ứng dụng web trên Google Cloud, bật Drive API, sao chép URI chuyển hướng và đăng ký đúng địa chỉ đó. Nhập **Client ID**, **Client Secret**, chọn **Lưu cấu hình Drive**, rồi **Kết nối Google Drive** và cấp quyền. Không cần SSH hay khởi động lại. Muốn đổi ứng dụng đã kết nối, hãy ngắt kết nối trước.

**Thư mục OAuth:** Nếu chưa chọn, lần xuất bản ghi mới đầu tiên sẽ tạo thư mục **OpenRoom**. Có thể mở, chọn hoặc tạo thư mục khác mà không ngắt kết nối. Chỉ chọn được thư mục ứng dụng có quyền ghi; dán liên kết không tự cấp quyền. Kiểm tra quyền chia sẻ của thư mục trước khi lưu. Tệp cũ không bị di chuyển.

Bản sao mới được phân theo **thư mục đã chọn / ngày bắt đầu từng phần theo giờ máy ghi / tên phòng**. Hai phòng trùng tên trong cùng ngày dùng chung thư mục con. Nếu Google từ chối, bản trên máy chủ vẫn còn; hệ thống không tự đổi nơi lưu. Xem nhãn Drive của từng phần để kiểm tra. Tài khoản dịch vụ vẫn ghi thẳng vào thư mục đã cấu hình.

Nếu dùng **Tài khoản dịch vụ**, cấp quyền ghi vào thư mục trên bộ nhớ dùng chung, dán nội dung tệp JSON và ID thư mục rồi lưu. Chỉ đổi thư mục thì để trống ô JSON. Kiểm tra bản ghi đầu tiên để xác nhận quyền tải lên. OpenRoom không hiện lại mã bí mật. Bảo vệ thư mục dữ liệu, sao lưu khóa mã hóa cùng đúng tệp cấu hình và mã hóa riêng bản sao lưu.

A configured export is attempted separately for each part. Check both the Drive badge and the destination account; permissions and quotas can prevent export. A failed export does not delete the local file. Deleting the local copy does not remove a Drive copy. Credentials and refresh tokens need the same protection as recordings.

## Storage policy for new parts / Chính sách lưu phần ghi mới

Open **Admin → Google Drive → Recording storage**. The choice is separate from attendance retention and does not attach deletion deadlines to historical recordings. No automatic removal is enabled by upgrading. The recording browser always sends each WebM part to the server first. Its confirmation is **not** confirmation from Google. Ensure there is enough space for pending and failed transfers.

| Policy | What is kept |
| --- | --- |
| Server only | New parts stay on this server, even with an authorized Drive account. |
| Server and Google Drive | Keep the local file even after a successful export. |
| Google Drive only | The server copy is temporary. Remove it only after verifying the remote ID, size and SHA-256, recording the destination durably and confirming access. |
| Google Drive with a temporary server copy | Choose 1, 3, 7, 15 or 30 days. Check the remote copy again before releasing the local file. |

For the last two options confirm the risk explicitly. **Drive becomes the only media copy after local cleanup.** A revoked grant, a deleted Drive file or access changes can then make the recording unavailable. Back up your Drive files separately. If the destination cannot be verified, retain the server file. Do not assume a failed transfer will be re-routed to a newly connected account. Check blocked transfers before retiring credentials. OpenRoom does not change permissions or delete the Google copy.

Vào **Quản trị → Google Drive → Chính sách lưu trữ**. Chọn **Chỉ máy chủ**, **Máy chủ và Google Drive**, **Chỉ Google Drive** hoặc **Google Drive và lưu tạm trên máy chủ** (1, 3, 7, 15 hoặc 30 ngày). Nâng cấp không tự xóa video cũ. Cấu hình này tách riêng với thời hạn lưu lịch sử tham dự.

Máy chủ luôn nhận từng phần trước. Xác nhận đã nhận không đồng nghĩa Google đã lưu. Hai chế độ dọn bản máy chủ cần xác nhận rõ ràng. Chỉ dọn sau khi kiểm tra đúng tệp, kích thước, mã kiểm tra SHA-256 và quyền tải, đồng thời lưu thông tin bản Drive. Không xác minh được thì vẫn giữ tệp máy chủ. Hãy dự phòng dung lượng cho phần đang chuyển hoặc chuyển lỗi. **Sau khi dọn, Drive là nơi duy nhất còn video**; hãy sao lưu độc lập và kiểm tra quyền trước khi đổi tài khoản. OpenRoom không xóa tệp trên Google Drive.

The temporary period begins at first verification. Saving a new policy cancels the previous policy’s automatic cleanup deadlines; it never schedules cleanup retroactively. The single writer checks pending work at startup and every 30 seconds, backing off from one minute to six hours after failures. It records an allocated Drive ID before upload and checks that ID again if a response was lost. A changed destination can block a retry.

Thời gian lưu tạm tính từ lần xác minh thành công đầu tiên. Khi lưu chính sách mới, lịch dọn của chính sách trước sẽ bị hủy. Máy chủ rà soát khi khởi động và mỗi 30 giây, tăng dần thời gian chờ thử lại từ một phút đến sáu giờ. Nếu đổi đích, hệ thống có thể chặn việc thử lại để tránh gửi nhầm.

## Recording library / Thư viện bản ghi

A session whose numbered parts have a gap between the first and the last part present is marked **Missing part N in this session**; the mark disappears once the part arrives. The last part is never assumed and parts are never grouped by room name.

Only administrators can browse saved files in **Admin → Recordings**. Each new press of Record starts a separate recording session, even if the room is reused or another host records at the same time. Older parts without an identifier are shown separately. Times and durations come from the recording browser; they do not establish attendance. Search by room or file and filter by local date or status. A matching part shows its whole group.

Open a session and play its parts in order. The player requests one part at a time (server first when present, otherwise Drive), not a merged movie. Use the next or previous controls or retry if playback stops. A missing file, a revoked grant or unsupported codecs can prevent playback. Each media request goes through the authenticated server and is audited, including requests for playback. Direct links to Google require the viewer’s own Drive access, do not change sharing, and are not counted as OpenRoom downloads.

**Delete server copy** verifies the Drive file and keeps the library entry and any saved AI summary. **Remove library entry** removes access through OpenRoom when only the Drive copy remains; save the Drive link first. **Delete permanently** destroys the only known copy of the part and removes its entry. None of these actions deletes a Drive file.

Using **Remove library entry** or **Delete permanently** on even one part permanently deletes the saved AI summary for the **entire recording session**. Copy the summary or download it as Markdown before confirming.

Trong **Quản trị → Bản ghi**, mỗi lần bấm ghi tạo một nhóm mới, kể cả khi ghi tiếp sau giờ nghỉ. Phần cũ không có mã phiên hiển thị riêng. Tìm theo phòng, tên tệp, ngày hoặc trạng thái. **Phát liên tục** lần lượt tải từng phần, không ghép video. Có thể chọn tải từ máy chủ hoặc Drive khi còn bản tương ứng. Xem và tải qua OpenRoom đều cần quyền quản trị và được ghi nhật ký. Mở liên kết trực tiếp trên Google cần quyền của tài khoản Google đang đăng nhập.

**Xóa bản trên máy chủ** kiểm tra lại tệp trên Drive và giữ cả mục trong thư viện lẫn bản tóm tắt AI đã lưu. **Gỡ khỏi thư viện** khiến bạn không thể truy cập phần chỉ còn trên Drive qua OpenRoom; hãy lưu liên kết Drive trước. **Xóa vĩnh viễn** xóa bản duy nhất được biết của phần đó và mục tương ứng trong thư viện. Các thao tác này không xóa tệp trên Drive.

Chọn **Gỡ khỏi thư viện** hoặc **Xóa vĩnh viễn** dù chỉ với một phần cũng sẽ xóa vĩnh viễn bản tóm tắt AI đã lưu của **toàn bộ phiên ghi**. Hãy sao chép bản tóm tắt hoặc tải tệp Markdown trước khi xác nhận.

## What the statistics mean

`GET /api/admin/analytics?days=N` groups rooms by their creation date (or first join after a history reset), not the date of each later visit. A room can have multiple sittings. Active minutes exclude breaks and time without a host. Total joins include reconnects. Display names are not verified identities; the bounded event history is not an attendance register.

## Optional summaries / Tóm tắt tùy chọn

After stopping and checking the saved parts, an administrator can request a draft for **one recording session**, not the whole reusable room. Recording consent alone does not authorize processing by OpenAI. [Setup, consent, costs and deletion](ai-summary.md).

Sau khi dừng ghi và kiểm tra các phần đã lưu, quản trị viên có thể yêu cầu tóm tắt **một phiên ghi**, không phải toàn bộ lịch sử phòng. Đồng ý ghi hình không đồng nghĩa với đồng ý để OpenAI xử lý. [Thiết lập, xin phép, chi phí và cách xóa](ai-summary.vi.md).
