# End-to-end media encryption (beta)

By default media is encrypted in transit only to the SFU. For a protected meeting:

1. On **Home → Schedule**, enable **End-to-end media encryption**. Use a recent desktop Chromium with `RTCRtpScriptTransform` over HTTPS (localhost for tests). Save the generated key before scheduling. Send it over a separate, authenticated private channel, never via meeting chat or the invite. Clear your clipboard. The server cannot recover the key.
2. Host and guests enter it on joining, including after a reload. **Before turning on any device**, click **E2EE** and compare all four groups with everyone over that separate channel. If there is no badge or a mismatch, **leave**. The code verifies a shared key, not a person. Losing a key, changing membership or suspecting disclosure means creating a new room with a fresh key.
3. Microphone, camera and shared screen content use SFrame. Chat, names, timing, IPs, packet sizes, codec headers and RTP audio levels are **not** covered. The SFU can still select speakers using levels, not decoded content; missing or inaccurate levels can impair selection. Single-layer VP8 loses adaptive thumbnail layers. The built-in recorder, upload and Drive export are off in this mode. An endpoint can still capture or redistribute content. With normal recording, optional Drive export sends copies to Google under its terms.

### Trust and implementation

Use trusted, matching client and server builds. This protects against an SFU observing media, not a malicious web origin replacing JavaScript, a compromised device, or a participant who knows the key. There is no forward secrecy, per-person authentication or automatic group rekey. Replays are tracked in a per-tab window, not across reloads. The invite still grants access to signaling and metadata. The public commitment is a mode check, not authorization. Do not roll back to an older server while protected invites exist: close those rooms first. Old clients cannot join protected rooms on an upgraded server.

The client generates 32 random bytes in memory. HKDF-SHA256 separates the public commitment, verification code and media base. Sender socket ID and source bind each stream; each new sender transform chooses a random 64-bit KID and monotonically increasing counter. [RFC 9605](https://www.rfc-editor.org/rfc/rfc9605) suite 0x0004 uses Web Crypto. Opus TOC and VP8 frame headers (1 and 3/10 bytes respectively) are clear authenticated metadata. OpenRoom's framing and shared-key distribution are application specific, not a claim of interoperability or an independent security audit. Unsupported clients and failed frames have no cleartext fallback.

On Node 22 run `node --experimental-strip-types --test client/test/sframe.mjs` (RFC vector, key separation, tamper, replay and reordering). The isolated `loadtest/break-flow.mjs` checks signaling. For browser QA use separate host and guest profiles. Try a wrong key, compare codes, verify audio energy and decoded frames increase, check approval starts no devices, then pause and resume. Test screen sharing separately.

<a id="vi"></a>
## Mã hóa đầu cuối âm thanh và hình ảnh (beta)

Mặc định, đường truyền chỉ được mã hóa đến máy chủ SFU. Để bảo vệ nội dung cuộc họp:

1. Vào **Trang chủ → Lên lịch**, bật **Mã hóa đầu cuối âm thanh và hình ảnh**. Dùng Chromium máy tính mới có `RTCRtpScriptTransform` qua HTTPS (localhost khi thử). Lưu khóa trước khi lên lịch, gửi riêng qua kênh tin cậy đã xác thực, không gửi cùng liên kết mời hoặc trong khung chat. Xóa khóa khỏi bộ nhớ tạm. Máy chủ không thể khôi phục khóa.
2. Chủ phòng và khách nhập khóa khi vào phòng hoặc tải lại trang. **Trước khi bật thiết bị**, bấm **E2EE** và đối chiếu cả bốn nhóm mã với mọi người qua kênh riêng. Không có nút này hoặc mã khác nhau thì **rời phòng**. Mã chỉ xác nhận cùng khóa, không xác minh danh tính. Tạo phòng mới với khóa mới khi mất hoặc lộ khóa, hay khi thay đổi thành viên.
3. SFrame bảo vệ nội dung mic, camera và màn hình chia sẻ. Tin nhắn, tên, thời điểm, IP, kích thước gói, tiêu đề bộ mã hóa và mức âm thanh RTP vẫn lộ với máy chủ. SFU dựa vào mức âm thanh để chọn người nói nên có thể chọn sai nếu thiếu dữ liệu. VP8 một lớp không tự giảm chất lượng ô nhỏ. Chức năng ghi hình, tải bản ghi lên máy chủ và xuất Drive bị tắt trong phòng này. Người tham gia vẫn có thể tự ghi lại. Ở phòng thường, nếu bật xuất Drive thì bản sao được gửi ra ngoài hạ tầng của bạn đến Google theo điều khoản của Google.

Chỉ dùng bản ứng dụng đáng tin cậy và đồng bộ phiên bản. Cơ chế này không chống được máy chủ web thay mã JavaScript, thiết bị bị kiểm soát hoặc người đã có khóa. Không có bảo mật chuyển tiếp, tự đổi khóa hay kiểm tra phát lại xuyên lần tải trang. Liên kết mời vẫn cho phép truy cập kênh báo hiệu và siêu dữ liệu. Máy chủ chỉ nhận giá trị đối chiếu công khai chứ không nhận khóa. Đóng các phòng mã hóa trước khi hạ phiên bản máy chủ. Đây là bản thử nghiệm, chưa được kiểm toán độc lập.
