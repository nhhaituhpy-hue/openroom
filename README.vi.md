# OpenRoom

[English](README.md) · [Trang giới thiệu](https://nhhaituhpy-hue.github.io/openroom/?lang=vi) · [Cài trong 5 phút](docs/install.vi.md) · [Hướng dẫn sử dụng](docs/usage.vi.md) · [Lịch học và họp](#lịch-học-và-họp) · [Kết nối AI Agent](docs/mcp.vi.md) · [Lộ trình](ROADMAP.md#vi) · [Đóng góp](CONTRIBUTING.md)

OpenRoom là phần mềm họp và dạy học trực tuyến mã nguồn mở (MIT) chạy trên máy chủ của bạn. Tạo phòng ngay trong trang quản trị hoặc nhờ AI Agent lên lịch qua MCP. Học viên mở liên kết hoặc quét mã QR, nhập tên và chờ duyệt nếu phòng chờ đang bật. Không cần tài khoản học viên.

**Bản beta trên nhánh `main`** · Dành cho thử nghiệm, chưa kiểm thử xâm nhập độc lập. [Triển khai trên máy chủ](docs/deployment.md#trien-khai) · [Kết quả kiểm thử](docs/distributed-qa.md) · [Góp ý bản thử](https://github.com/nhhaituhpy-hue/openroom/issues/3)

[![OpenRoom: khách xin phát biểu trong phòng minh họa](site/class.png)](https://nhhaituhpy-hue.github.io/openroom/?lang=vi)

## Tóm tắt buổi học và cuộc họp bằng OpenAI API

Tại **Quản trị → Thư viện bản ghi**, chọn một phiên ghi để tạo bản nháp bằng tiếng Việt hoặc tiếng Anh. Bản tóm tắt bài học nêu kiến thức, ví dụ và bài tập. Biên bản họp phân biệt đề xuất với quyết định và nêu người thực hiện, thời hạn nếu có trong lời nói. Quản trị viên có thể xem lại, sao chép, tải về, tạo lại hoặc xóa riêng bản tóm tắt.

Tính năng mặc định tắt. Khi quản trị viên xác nhận đã có sự đồng ý, máy chủ tách âm thanh từ các phần WebM lưu trên máy chủ hoặc Google Drive, gửi âm thanh đến OpenAI để chép lời rồi dùng Responses API để tóm tắt. Không gửi video cho OpenAI. Dùng khóa OpenAI của đơn vị, có tính phí. Kiểm tra lại nội dung trước khi chia sẻ. Không cần OpenAI để mở lớp hay ghi hình.

[Cài đặt và sử dụng](docs/ai-summary.vi.md) · [Ví dụ minh họa](https://nhhaituhpy-hue.github.io/openroom/?lang=vi#ai-summaries) · [Mã nguồn](server/src/openaiSummary.ts) · [Kiểm thử với dịch vụ mô phỏng](server/test/summary-api.mjs)

## Trong lớp học

Nút **Mọi người** báo khi có khách chờ vào phòng, xin phát biểu hoặc xin chia sẻ màn hình. Hiệu ứng ngắn giúp chủ phòng nhận ra yêu cầu mới. Khách tự bật thiết bị sau khi được duyệt. Camera bật và tắt với hiệu ứng TV cổ. Muốn bỏ qua hiệu ứng, hãy bật chế độ giảm chuyển động trên thiết bị.

Trong **Mọi người**, bật **Ngưng nhận thêm người vào** để hủy yêu cầu đang chờ và tắt thông báo xin vào mà không ngắt người đang họp. Tắt nút này để nhận khách trở lại.

[Tài khoản và bộ phận](docs/departments.vi.md) — Trong trang quản trị, tạo bộ phận và cấp tài khoản riêng cho từng chủ phòng. Người phụ trách có thể quản lý các phòng thông thường trong bộ phận. Không cần máy chủ email.

[Bảo vệ phòng](docs/protection.vi.md) — Giới hạn lượt truy cập giúp giảm yêu cầu vào phòng dồn dập. Chế độ tự động dùng ALTCHA tự host. Có thể chọn Cloudflare Turnstile. Xem thống kê và cấu hình bảo vệ trong trang quản trị, hoặc yêu cầu xác minh mọi khách mới trong Mọi người.

Khi nghỉ trưa hoặc học tiếp vào hôm sau, cả lớp dùng lại liên kết cũ nếu còn hiệu lực. Thao tác **Tạm nghỉ** dừng đồng hồ, ghi hình và kết nối âm thanh, hình ảnh. Giờ hẹn hiển thị theo múi giờ của từng người. Chỉ chủ phòng mới có thể tiếp tục buổi học. Mic và camera không tự bật lại.

![OpenRoom khi tạm nghỉ: chỉ chủ phòng có thể tiếp tục, mic và camera vẫn tắt](assets/break.png)

[Video hướng dẫn trong phòng](site/walkthrough.mp4) · Video dùng bản cũ. Khi cài đặt, hãy làm theo các bước dưới đây.

## Dùng thử trên một máy tính

Dùng máy tính riêng có Git, Docker Engine 28 trở lên, Compose 2.24 trở lên và Chromium hoặc Chrome. Không cần `.env`, tên miền hay dịch vụ gửi thư.

> [!IMPORTANT]
> **Thiết lập ngay sau khi triển khai.** Người hoàn tất bước 1 đầu tiên sẽ trở thành quản trị viên. Sau đó, trình thiết lập đóng vĩnh viễn. Không cần VPN hay IP cố định. Thời hạn 15 phút tính từ lần khởi động đầu tiên, không gia hạn khi khởi động lại.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose up
```

1. Mở [http://localhost:8088](http://localhost:8088). Lần đầu, trang tự chuyển đến `/admin`. Nhập tên, email và mật khẩu riêng (15–128 ký tự, ít nhất 6 ký tự khác nhau). Bạn đăng nhập ngay, không cần OTP.
2. Chọn **Bỏ qua, cấu hình sau** nếu chưa cần gửi thư. Tạo phòng ngay trên trang quản trị, giữ phòng chờ đang bật. Sao chép liên kết mời hoặc tải mã QR, sau đó chọn **Vào với vai trò chủ phòng**.
3. Mở liên kết trong cửa sổ ẩn danh trên **cùng máy**, nhập tên khách rồi duyệt khách ở cửa sổ chủ phòng. Thử giơ tay, duyệt phát biểu và bật mic của khách.

Nhấn `Ctrl+C` để dừng và giữ nguyên `./data` cho lần đăng nhập sau. [Cài trong năm phút và xử lý sự cố](docs/install.vi.md) · [Nâng cấp máy chủ cũ](docs/auth.md#nang-cap)

## OpenRoom làm được gì?

Mở [hướng dẫn sử dụng](docs/usage.vi.md) hoặc chọn một việc dưới đây. Trên máy chủ riêng, bấm **Giới thiệu & hướng dẫn OpenRoom** ở cuối trang quản trị để mở trang dự án trong thẻ mới.

| Việc cần làm | Thao tác và giới hạn |
| --- | --- |
| [Vào lớp](docs/usage.vi.md#join) | Nhập mã, mở liên kết khách hoặc quét QR. Chờ chủ phòng duyệt nếu có phòng chờ. Ban đầu bạn chỉ nghe, xem và trò chuyện. Có thể thử loa, micro, camera và kết nối máy chủ trước khi vào. |
| [Quản lý lời mời](docs/usage.vi.md#invites) | Tìm phòng tại `/home`, sao chép mã hoặc cả liên kết, in QR, bật duyệt khách, thay liên kết sắp hết hạn hoặc thu hồi. Thu hồi không ngắt người đã vào. |
| [Điều phối](docs/usage.vi.md#classroom) | Trò chuyện, ghim một ô, chọn Tiêu điểm hoặc xem khách theo trang. Duyệt phát biểu và chia sẻ màn hình riêng. Học viên tự kết thúc lượt; chủ phòng có thể mời khách ra mà không cấm vào lại. Chế độ **Chỉ nghe** ngừng nhận hình camera trên máy bạn nhưng vẫn giữ tiếng và màn hình chia sẻ; nút **Kết nối** hiện độ trễ, mất gói âm thanh của chính bạn và cảnh báo khi mạng yếu kèm gợi ý **Chỉ nghe**. Khi [tạm nghỉ](docs/usage.vi.md#breaks), có thể hẹn giờ và nhắn một dòng cho người trong phòng. |
| [Ghi hình sau khi xin phép](docs/usage.vi.md#record) | Trình duyệt chủ phòng lưu từng phần WebM có đánh số. Chú ý cảnh báo hai giờ, khách cuối rời đi và sắp hết phiên đăng nhập. Không tự ghi lại sau gián đoạn. |
| [Quản lý bản ghi](docs/usage.vi.md#library) | Quản trị viên lọc phiên, phát liên tục, tải từ từng nguồn, gửi lại và giải phóng dung lượng. [Nơi lưu](docs/usage.vi.md#drive): máy chủ, cả hai, chỉ Drive hoặc Drive và lưu tạm trên máy chủ. Gỡ mục khỏi thư viện không xóa tệp Google. |
| [Quản trị truy cập](docs/usage.vi.md#accounts) | Đăng nhập bằng mật khẩu, chọn tên miền chủ phòng, tùy chọn SMTP, Resend hoặc đăng nhập qua tổ chức (OIDC). Xem thống kê, lịch sử và yêu cầu xem, tải. [Thời hạn lưu lịch sử](docs/usage.vi.md#privacy) không áp dụng cho tệp ghi hình. |
| [Công cụ trong phòng](docs/usage.vi.md#room-tools) | Phản hồi nhanh, hỏi đáp có ủng hộ, bình chọn nhanh, trợ lý của chủ phòng, chương trình buổi, bảng trắng có xuất PDF, con trỏ và ghi chú khi trình chiếu, nhóm thảo luận có hẹn giờ trở về, phụ đề trực tiếp kèm bản dịch tiếng Anh tùy chọn, và hộp chọn thiết bị. |
| [Điểm danh, tài liệu và mẫu phòng](docs/usage.vi.md#reports) | Điểm danh theo tài khoản hoặc kết nối kèm xuất `.xlsx`, tài liệu riêng tư có liên kết giới hạn thời gian, mẫu phòng, và nhắc lịch qua email. |
| [Công cụ lịch](docs/usage.vi.md#calendar-tools) | Tải một phòng đã hẹn giờ thành tệp `.ics`; đổi giờ hoặc huỷ riêng một buổi trong chuỗi. |
| [Công cụ quản trị](docs/usage.vi.md#admin-tools) | Dung lượng bản ghi, tải máy chủ, thống kê sử dụng sau khi duyệt chính sách, sao lưu và khôi phục cấu hình, tên/logo/màu nhấn, cài như ứng dụng, và webhook n8n tùy chọn. |

## Lịch học và họp

### Lịch tháng cho quản trị viên · `/calendar`

Vào **Quản trị → Lịch tháng**. Mỗi ô ngày có lịch cho biết số buổi và tên rút gọn. Dùng hai mũi tên để chuyển tháng hoặc chọn **Hôm nay** để quay về tháng hiện tại. Bấm vào một ngày để xem đủ các buổi, chỉnh sửa lịch hoặc chọn **Lên lịch** với ngày đã điền sẵn.

Ở chế độ ngày, cả hai lịch đều hiển thị trọn tuần **Thứ Hai → Chủ nhật**. Chọn ngày để xem các buổi bên dưới. Hai mũi tên chuyển tuần và giữ nguyên thứ đang chọn, kể cả khi tuần nằm giữa hai tháng.

### Lịch công khai cho người tham dự · `/schedule`

**Mọi buổi đều riêng tư theo mặc định.** Khi tạo hoặc sửa buổi, nhập **Đối tượng tham dự**, chọn **Đánh dấu quan trọng** nếu cần, rồi bật **Hiển thị trên lịch công khai** và lưu. Bỏ chọn và lưu lại để gỡ lịch mà không hủy phòng.

Ví dụ lúc 09:15, hai buổi cùng bắt đầu lúc 09:00 nhưng dành cho hai nhóm khác nhau:

| Giờ địa phương | Buổi | Đối tượng | Trạng thái theo lịch |
| --- | --- | --- | --- |
| 09:00–09:45 | **Vật lý 10 · Quan trọng** | Học viên lớp A | Đang diễn ra |
| 09:00–09:30 | Họp đầu học kỳ | Phụ huynh | Đang diễn ra |
| 10:00–10:30 | Hướng dẫn nhập học | Học viên mới | Sắp tới |

Chia sẻ đường dẫn `/schedule` trên máy chủ của bạn. Khách không cần đăng nhập để xem lịch ngày hoặc tháng. Trạng thái **Sắp tới → Đang diễn ra → Đã kết thúc** tự cập nhật theo giờ bắt đầu và kết thúc dự kiến, không theo số người đang ở trong phòng.

**Xem lịch không đồng nghĩa với được vào phòng.** Bảng không hiển thị ghi chú nội bộ, email người tham dự, mã mời, liên kết mời hay mã QR. Chỉ dùng tên nhóm trong phần công khai và gửi lời mời riêng cho khách. [Hướng dẫn quản lý lịch](docs/schedule.md#vi) · [Xem ví dụ trên trang giới thiệu](https://nhhaituhpy-hue.github.io/openroom/?lang=vi#schedule)

## Kết nối AI Agent qua MCP

> “Lên lịch lớp Vật lý 10 vào thứ Hai tới lúc 8 giờ sáng, giờ Việt Nam. Thời lượng 45 phút, bật phòng chờ và trả về mã QR cho học viên.”

Trong **Cài đặt → Khóa API → Tạo khóa API**, đặt tên và hạn dùng cho từng khóa. Chọn quyền theo công việc. Ví dụ trên cần `rooms:write` và `invites:write`. Nếu chỉ muốn xem lịch, giữ quyền mặc định `rooms:read`.

| Quyền | 8 công cụ tích hợp |
| --- | --- |
| `rooms:read` | `rooms_list`, `rooms_get`, `rooms_status` — xem phòng và trạng thái, không trả mã mời |
| `rooms:write` | `rooms_create`, `rooms_reschedule`, `rooms_cancel` — tạo, đổi lịch và hủy buổi |
| `invites:write` | `invites_get`, `invites_rotate` — lấy hoặc đổi mã mời, liên kết khách và ảnh QR PNG |

Để công khai buổi mới qua `rooms_create`, cần cả `rooms:write` và `schedule:publish`. Truyền `scheduledAt` kèm múi giờ và đặt `publicSchedule: true`. Dùng `audience` cho tên nhóm, `important` cho nhãn quan trọng; `description` vẫn là ghi chú nội bộ. Khóa cũ không tự có quyền công khai.

Khóa chỉ hiện một lần. Lưu vào trình quản lý bí mật của ứng dụng, không dán vào hội thoại. Bạn có thể xem lần dùng cuối, thay hoặc thu hồi khóa. Quyền áp dụng cho tất cả phòng thường của tài khoản quản trị, không bao gồm phòng mã hóa đầu cuối, quản lý khóa hay cấu hình hệ thống.

Kết nối bằng **Streamable HTTP** tại `http://localhost:8088/mcp` trên cùng máy. Khi truy cập từ xa, đặt `MCP_PUBLIC_ORIGIN=https://room.example.com` theo tên miền HTTPS của bạn rồi dùng đường dẫn `/mcp`. [Cấu hình Codex, VS Code và xác thực Bearer](docs/mcp.vi.md)

## Khi mời người ở nơi khác

Làm theo [hướng dẫn triển khai](docs/deployment.md#trien-khai). Cấu hình HTTPS và cổng WebRTC, rồi kiểm tra âm thanh, hình ảnh từ mạng khác. Lấy liên kết mời ở trang HTTPS: mã QR hoặc liên kết `localhost` chỉ dùng được trên máy ban đầu.

Nếu mạng hạn chế kết nối trực tiếp, xem [cách bật TURN tự quản và mở cổng tường lửa](docs/turn.vi.md). Mặc định không dùng STUN/TURN công cộng. TURN tự quản đã cấu hình được nhưng chưa thử trên NAT công cộng hay mạng trường thật.

Các tệp riêng tư lưu cấu hình, mã mời, lịch sử phòng, mã băm của khóa API và hoạt động gần đây của AI Agent. OTP và phiên đăng nhập chỉ nằm trong bộ nhớ và hết hiệu lực khi khởi động lại. [Sao lưu dữ liệu và khóa trước khi nâng cấp](docs/auth.md#nang-cap). Nếu cần gửi thư, bạn có thể dùng SMTP hoặc Resend.

Nếu ghi hình, mỗi phần được gửi đến máy chủ trước. Khi bật xuất Drive, bản sao được gửi tới Google. Sau khi xác minh và dọn bản trên máy chủ, Drive có thể là nơi duy nhất còn video. Mặc định, WebRTC chỉ mã hóa đường truyền đến máy chủ trung chuyển. Khi lên lịch, có thể bật [mã hóa đầu cuối âm thanh và hình ảnh (beta)](docs/e2ee.md#vi): trên Chromium máy tính bản mới, chỉ tiếng và hình (kể cả màn hình chia sẻ). Tin nhắn chat không được mã hóa đầu cuối, không có forward secrecy, và việc cấm ghi hình cùng kiểm tra sai khóa chỉ do client thực thi, máy chủ không chặn. Chỉ gửi liên kết mời cho người được phép vào phòng.

## Quy mô và giới hạn

Trong [thử nghiệm 31 trình duyệt](docs/distributed-qa.md), cả 30 khách nhận được tiếng và hình của chủ phòng. Khi tất cả cùng phát, máy khách đạt 100% CPU và tín hiệu âm thanh đo được không đều. Khi chỉ ba người phát biểu, kết quả ổn định hơn. Đây là thử nghiệm dùng thiết bị ảo, không phải số người dùng thực tế.

Mặc định, mỗi người nhận tối đa ba nguồn tiếng và sáu camera, cộng với màn hình chia sẻ. Mỗi nguồn tiếng được phát riêng, nên có thể nghe nhiều người nói cùng lúc. `MAX_PEERS_PER_ROOM=500` là giới hạn cấu hình, không phải cam kết tải. Hãy [đo trên máy chủ của bạn](docs/load-testing.md) trước khi tổ chức lớp đông người.

- [Hướng dẫn buổi học đầu tiên](docs/getting-started.md) · [Phân quyền](docs/auth.md) · [Phòng học nhiều ngày](docs/long-sessions.md)
- [Ghi hình](docs/recording.md) · [Khắc phục sự cố](SUPPORT.md) · [Báo lỗi bảo mật riêng tư](SECURITY.md)
- [Kiểm tra phát hành và tình trạng đánh giá (ảnh đã ký và SBOM dự kiến cho bản 1.0; hiện chưa có ảnh đã ký, chưa kiểm thử xâm nhập độc lập)](docs/release-security.md#tiếng-việt)
## Phát triển

**GPT hỗ trợ viết mã. Bạn làm chủ lớp học.**

OpenRoom là dự án mã nguồn mở độc lập. Chúng tôi dùng các mô hình GPT của OpenAI để viết mã, kiểm thử và soạn hướng dẫn song ngữ. Bạn có thể tự mở lớp mà không cần tài khoản hay khóa API của OpenAI.

- [Giấy phép MIT](LICENSE) · [Ưu tiên phát triển](ROADMAP.md#vi) · [Lịch sử thay đổi](CHANGELOG.md)
