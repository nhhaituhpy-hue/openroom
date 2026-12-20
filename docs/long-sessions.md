# Breaks in a multi-day room

Keep the same invite. Use **Take a break**, not Delete, for lunch or an overnight pause. The return time is an instant shown in each browser’s timezone, not an instruction to open the microphone. Only a signed-in host can resume. Hosts must sign in again if their login expires. Joining or resuming does not grant camera/mic consent.

A room clock starts with the first host and stops when the last host leaves. A host returning within five minutes continues the same sitting, excluding the disconnected interval. An explicit resume always begins a new sitting. The total is cumulative across sittings. The last 100 sitting boundaries are kept; existing join history is preserved. Legacy meetings have no reliable historic active duration; it is not estimated from room creation. This is not a verified attendance ledger.

Break transitions use the existing single-server, atomic JSON store before broadcast. Active clocks are checkpointed every 30 seconds. An abrupt failure may lose the last interval. Mount DATA_DIR persistently. No second node may write to the same file. During a break the server releases the media transports but leaves chat and the roster connected. Chat is not archived and only the most recent 300 lines stay in the page. Guest permissions and queued hands are not restored for a new connection.

Recording is browser-side. Independent numbered WebM parts rotate after about 120 seconds or 12 MiB (checked on data events). Leaving, disconnecting or pausing ends recording; restart it manually. Wait for confirmation before closing the tab. An unconfirmed upload offers a local copy while the tab is open. A killed/sleeping browser may lose an unfinished part. Monitor free space: uploads are refused below 512 MiB free, not automatically deleted. Keep the proxy upload limit at least 32 MiB. If enabled, Drive exports individual files.

## An open room is not an unattended recorder

- A reusable room, the meeting clock, a browser login and a recording are separate. The scheduled end changes the calendar, not the live call. The last person leaving releases an empty SFU room after about 30 seconds; persistent room data is separate. Invitation expiry restricts new guest joins, not ongoing recording.
- Each recording runs in the browser that started it. A connected host can keep recording even with no guests and no camera. There is no separate recording time limit or inactivity cutoff. Ordinary sign-in defaults to 12 hours **from login**, not from pressing Record; operators can change it. Expiry ends the host connection and can prevent upload of the last part. A second host does not take over the first recorder; an independently started recorder can continue.
- For a planned break, stop recording, wait for confirmation, then pause. Resume the room and start recording again with consent. A short reconnect may preserve the sitting number but never restarts recording. Crashes can lose the unfinished part. Export of previously accepted parts may finish after stopping. Failed transfers are queued for retry when the original destination remains available. A changed destination can block retry. Neither the attendance retention setting nor closing a room deletes recording files.

## Phòng mở lâu và bản ghi

Phòng còn tồn tại không có nghĩa là đang ghi. Chỉ trình duyệt của người bấm **Ghi hình** mới ghi. Hết giờ trên lịch hoặc học viên rời hết không tự dừng ghi. Nếu bỏ quên tab đang ghi, máy có thể tiếp tục ghi cả khi chỉ còn chủ phòng. Phiên đăng nhập thông thường mặc định là 12 giờ kể từ lúc đăng nhập; đây không phải hạn mức ghi hình. Không chờ đến khi phiên hết hạn mới lưu.

Trước khi nghỉ dài hoặc rời phòng, hãy **dừng ghi và chờ lưu xong**. Khi tạm nghỉ, ứng dụng dừng ghi và cố lưu phần cuối. Sau khi tiếp tục hoặc kết nối lại, phải bấm ghi lại. Nếu mạng mất, đừng đóng tab khi còn đường dẫn tải bản sao cục bộ. Mỗi phần WebM được lưu riêng; xác nhận lưu trên máy chủ không đồng nghĩa Google đã nhận tệp. Không tự xóa bản ghi theo thời hạn lưu lịch sử.

## Verification
- server: `npm run build && npm test` in a clean checkout.
- `node loadtest/break-flow.mjs` only against an isolated loopback dev server on port 3000, with LOG_OTP=1, no email provider and review@example.test authorized.
- `node loadtest/record-rollover.mjs` only against the QA simulator with CONTROL_PORT=9440 and an admin test host. Start the Vite dev client with VITE_REVIEW_PART_MS=5000 for this accelerated check. This is ignored in production builds. Test with an empty microphone mix as well as active speakers.
