# OpenRoom

[English](README.md) · [Trang giới thiệu](https://nhhaituhpy-hue.github.io/openroom/?lang=vi) · [Cài trong 5 phút](docs/install.vi.md) · [Kết nối AI Agent](docs/mcp.vi.md) · [Lộ trình](ROADMAP.md#vi) · [Đóng góp](CONTRIBUTING.md)

OpenRoom là phần mềm họp và dạy học trực tuyến mã nguồn mở (MIT) chạy trên máy chủ của bạn. Tạo phòng ngay trong trang quản trị hoặc nhờ AI Agent lên lịch qua MCP. Học viên mở liên kết hoặc quét mã QR, nhập tên và chờ duyệt nếu phòng chờ đang bật. Không cần tài khoản học viên.

**Bản beta trên nhánh `main`** · Dành cho thử nghiệm, chưa kiểm thử xâm nhập độc lập. [Triển khai trên máy chủ](docs/deployment.md#trien-khai) · [Kết quả kiểm thử](docs/distributed-qa.md) · [Góp ý bản thử](https://github.com/nhhaituhpy-hue/openroom/issues/3)

## Trong lớp học

Học viên có thể nghe, xem, nhắn tin và giơ tay. Khi giáo viên duyệt phát biểu, học viên tự quyết định lúc bật mic hoặc camera.

Khi nghỉ trưa hoặc học tiếp vào hôm sau, cả lớp dùng lại liên kết cũ. Thao tác **Tạm nghỉ** dừng đồng hồ, ghi hình và kết nối âm thanh, hình ảnh. Giờ hẹn hiển thị theo múi giờ của từng người. Chỉ chủ phòng mới có thể tiếp tục buổi học. Mic và camera không tự bật lại.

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

## Lịch học và họp

Trong trang quản trị, mở **Lịch tháng** (`/calendar`) rồi chọn một ngày để xem chi tiết, tạo hoặc sửa buổi. **Lịch công khai** (`/schedule`) hiển thị theo ngày hoặc tháng, theo giờ địa phương của người xem. Chỉ những buổi được bật công khai mới xuất hiện. Khách vẫn cần lời mời riêng để vào phòng. [Cách quản lý lịch và quyền riêng tư](docs/schedule.md#vi)

## Kết nối AI Agent qua MCP

> “Lên lịch lớp Vật lý 10 vào thứ Hai tới lúc 8 giờ sáng, giờ Việt Nam. Thời lượng 45 phút, bật phòng chờ và trả về mã QR cho học viên.”

Trong **Cài đặt → Khóa API → Tạo khóa API**, đặt tên và hạn dùng cho từng khóa. Chọn quyền theo công việc. Ví dụ trên cần `rooms:write` và `invites:write`. Nếu chỉ muốn xem lịch, giữ quyền mặc định `rooms:read`.

| Quyền | 8 công cụ tích hợp |
| --- | --- |
| `rooms:read` | `rooms_list`, `rooms_get`, `rooms_status` — xem phòng và trạng thái, không trả mã mời |
| `rooms:write` | `rooms_create`, `rooms_reschedule`, `rooms_cancel` — tạo, đổi lịch và hủy buổi |
| `invites:write` | `invites_get`, `invites_rotate` — lấy hoặc đổi mã mời, liên kết khách và ảnh QR PNG |

Để đăng buổi mới lên lịch công khai, cấp thêm `schedule:publish` cùng `rooms:write` và đặt `publicSchedule: true`.

Khóa chỉ hiện một lần. Lưu vào trình quản lý bí mật của ứng dụng, không dán vào hội thoại. Bạn có thể xem lần dùng cuối, thay hoặc thu hồi khóa. Quyền áp dụng cho tất cả phòng thường của tài khoản quản trị, không bao gồm phòng mã hóa đầu cuối, quản lý khóa hay cấu hình hệ thống.

Kết nối bằng **Streamable HTTP** tại `http://localhost:8088/mcp` trên cùng máy. Khi truy cập từ xa, đặt `MCP_PUBLIC_ORIGIN=https://room.example.com` theo tên miền HTTPS của bạn rồi dùng đường dẫn `/mcp`. [Cấu hình Codex, VS Code và xác thực Bearer](docs/mcp.vi.md)

## Khi mời người ở nơi khác

Làm theo [hướng dẫn triển khai](docs/deployment.md#trien-khai). Cấu hình HTTPS và cổng WebRTC, rồi kiểm tra âm thanh, hình ảnh từ mạng khác. Lấy liên kết mời ở trang HTTPS: mã QR hoặc liên kết `localhost` chỉ dùng được trên máy ban đầu.

Nếu mạng hạn chế kết nối trực tiếp, xem [cách bật TURN tự quản và mở cổng tường lửa](docs/turn.vi.md). Mặc định không dùng STUN/TURN công cộng. TURN tự quản đã cấu hình được nhưng chưa thử trên NAT công cộng hay mạng trường thật.

Các tệp riêng tư lưu cấu hình, mã mời, lịch sử phòng, mã băm của khóa API và hoạt động gần đây của AI Agent. OTP và phiên đăng nhập chỉ nằm trong bộ nhớ và hết hiệu lực khi khởi động lại. [Sao lưu dữ liệu và khóa trước khi nâng cấp](docs/auth.md#nang-cap). Nếu cần gửi thư, bạn có thể dùng SMTP hoặc Resend.

Bản ghi lưu trên đĩa và có thể sao chép sang Google Drive nếu quản trị viên kết nối dịch vụ. Mặc định, WebRTC chỉ mã hóa đường truyền đến máy chủ trung chuyển. Khi lên lịch, có thể bật [mã hóa đầu cuối âm thanh và hình ảnh (beta)](docs/e2ee.md#vi): chỉ trên trình duyệt Chromium, chỉ tiếng và hình. Tin nhắn chat không được mã hóa đầu cuối, không có forward secrecy, và việc cấm ghi hình cùng kiểm tra sai khóa chỉ do client thực thi, máy chủ không chặn. Chỉ gửi liên kết mời cho người được phép vào phòng.

## Quy mô và giới hạn

Trong [thử nghiệm 31 trình duyệt](docs/distributed-qa.md), cả 30 khách nhận được tiếng và hình của chủ phòng. Khi tất cả cùng phát, máy khách đạt 100% CPU và tín hiệu âm thanh đo được không đều. Khi chỉ ba người phát biểu, kết quả ổn định hơn. Đây là thử nghiệm dùng thiết bị ảo, không phải số người dùng thực tế.

Mặc định, mỗi người nhận tối đa ba nguồn tiếng và sáu camera, cộng với màn hình chia sẻ. `MAX_PEERS_PER_ROOM=500` là giới hạn cấu hình, không phải cam kết tải. Hãy [đo trên máy chủ của bạn](docs/load-testing.md) trước khi tổ chức lớp đông người.

- [Hướng dẫn buổi học đầu tiên](docs/getting-started.md) · [Phân quyền](docs/auth.md) · [Phòng học nhiều ngày](docs/long-sessions.md)
- [Ghi hình](docs/recording.md) · [Khắc phục sự cố](SUPPORT.md) · [Báo lỗi bảo mật riêng tư](SECURITY.md)
- [Kiểm tra phát hành và tình trạng đánh giá (ảnh đã ký và SBOM dự kiến cho bản 1.0; hiện chưa có ảnh đã ký, chưa kiểm thử xâm nhập độc lập)](docs/release-security.md#tiếng-việt)
## Phát triển

**GPT hỗ trợ viết mã. Bạn làm chủ lớp học.**

OpenRoom là dự án mã nguồn mở độc lập. Chúng tôi dùng các mô hình GPT của OpenAI để viết mã, kiểm thử và soạn hướng dẫn song ngữ. Bạn có thể tự mở lớp mà không cần tài khoản hay khóa API của OpenAI.

- [Giấy phép MIT](LICENSE) · [Ưu tiên phát triển](ROADMAP.md#vi) · [Lịch sử thay đổi](CHANGELOG.md)
