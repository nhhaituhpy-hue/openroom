# OpenRoom

[Lộ trình phát triển](ROADMAP.md#vi) · [Video hướng dẫn](site/walkthrough.mp4) · [Góp ý bản thử](https://github.com/nhhaituhpy-hue/openroom/issues/3)

[English](README.md) · [Cài trong năm phút](docs/install.vi.md) · [Triển khai máy chủ (beta, chưa kiểm thử xâm nhập độc lập)](docs/deployment.md#trien-khai) · [Kết quả kiểm thử](docs/distributed-qa.md) · [Đóng góp](CONTRIBUTING.md)

OpenRoom là phần mềm họp và dạy học trực tuyến chạy trên máy chủ của bạn. Giáo viên tạo phòng và gửi liên kết cho học viên. Học viên không cần tài khoản. Mọi người có thể nghe, xem, nhắn tin và giơ tay. Khi giáo viên duyệt, học viên tự bật mic hoặc camera.

Khi nghỉ trưa hoặc học tiếp vào hôm sau, cả lớp dùng lại liên kết cũ. Thao tác **Tạm nghỉ** dừng đồng hồ, ghi hình và kết nối âm thanh, hình ảnh. Giờ hẹn hiển thị theo múi giờ của từng người. Chỉ chủ phòng mới có thể tiếp tục buổi học. Mic và camera không tự bật lại.

**GPT hỗ trợ viết mã. Bạn làm chủ lớp học.**

OpenRoom là dự án mã nguồn mở độc lập. Chúng tôi dùng các mô hình GPT của OpenAI để viết mã, kiểm thử và soạn hướng dẫn song ngữ. Bạn có thể tự mở lớp mà không cần tài khoản hay khóa API của OpenAI.

[Kết nối AI Agent: MCP và khóa API](docs/mcp.vi.md)

## Dùng thử trên một máy tính

Dùng máy tính riêng có Git, Docker Engine 28 trở lên, Compose 2.24 trở lên và Chromium hoặc Chrome. Không cần `.env`, tên miền hay dịch vụ gửi thư.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose up
```

1. Mở [http://localhost:8088](http://localhost:8088). Lần đầu, trang tự chuyển đến `/admin`. Nhập tên, email và mật khẩu riêng (15–128 ký tự, ít nhất 6 ký tự khác nhau). Bạn đăng nhập ngay, không cần OTP.
2. Bỏ qua bước gửi email hoặc mở cài đặt thư. Tạo phòng ngay trên trang quản trị, giữ phòng chờ đang bật. Sao chép liên kết mời hoặc tải mã QR, sau đó chọn **Vào với vai trò chủ phòng**.
3. Mở liên kết trong cửa sổ ẩn danh trên **cùng máy**, nhập tên khách rồi duyệt khách ở cửa sổ chủ phòng. Thử giơ tay, duyệt phát biểu và bật mic của khách.

**Thiết lập ngay sau khi triển khai.** Người hoàn tất bước 1 đầu tiên sẽ trở thành quản trị viên. Sau đó, trình thiết lập đóng vĩnh viễn. Không cần VPN hay IP cố định. Thời hạn 15 phút tính từ lần khởi động đầu tiên, không gia hạn khi khởi động lại. Nhấn `Ctrl+C` để dừng và giữ nguyên `./data` cho lần đăng nhập sau. [Cài trong năm phút và xử lý sự cố](docs/install.vi.md) · [Nâng cấp máy chủ cũ](docs/auth.md#nang-cap)

## Khi mời người ở nơi khác

Làm theo [hướng dẫn triển khai](docs/deployment.md#trien-khai). Cấu hình HTTPS và cổng WebRTC, rồi kiểm tra âm thanh, hình ảnh từ mạng khác. Lấy liên kết mời ở trang HTTPS: mã QR hoặc liên kết `localhost` chỉ dùng được trên máy ban đầu.

Nếu mạng hạn chế kết nối trực tiếp, xem [cách bật TURN tự quản và mở cổng tường lửa](docs/turn.vi.md). Mặc định không dùng STUN/TURN công cộng. TURN tự quản đã cấu hình được nhưng chưa thử trên NAT công cộng hay mạng trường thật.

Tệp JSON lưu cấu hình, mã mời và lịch sử phòng. OTP và phiên đăng nhập chỉ nằm trong bộ nhớ và hết hiệu lực khi khởi động lại. [Sao lưu dữ liệu và khóa trước khi nâng cấp](docs/auth.md#nang-cap). Nếu cần gửi thư, bạn có thể dùng SMTP hoặc Resend.

Bản ghi lưu trên đĩa và có thể sao chép sang Google Drive nếu quản trị viên kết nối dịch vụ. Mặc định, WebRTC chỉ mã hóa đường truyền đến máy chủ trung chuyển. Khi lên lịch, có thể bật [mã hóa đầu cuối âm thanh và hình ảnh (beta)](docs/e2ee.md#vi): chỉ trên trình duyệt Chromium, chỉ tiếng và hình. Tin nhắn chat không được mã hóa đầu cuối, không có forward secrecy, và việc cấm ghi hình cùng kiểm tra sai khóa chỉ do client thực thi, máy chủ không chặn. Chỉ gửi liên kết mời cho người được phép vào phòng.

## Quy mô và giới hạn

Trong [thử nghiệm 31 trình duyệt](docs/distributed-qa.md), cả 30 khách nhận được tiếng và hình của chủ phòng. Khi tất cả cùng phát, máy khách đạt 100% CPU và tín hiệu âm thanh đo được không đều. Khi chỉ ba người phát biểu, kết quả ổn định hơn. Đây là thử nghiệm dùng thiết bị ảo, không phải số người dùng thực tế.

Mặc định, mỗi người nhận tối đa ba nguồn tiếng và sáu camera, cộng với màn hình chia sẻ. `MAX_PEERS_PER_ROOM=500` là giới hạn cấu hình, không phải cam kết tải. Hãy [đo trên máy chủ của bạn](docs/load-testing.md) trước khi tổ chức lớp đông người.

- [Hướng dẫn buổi học đầu tiên](docs/getting-started.md) · [Phân quyền](docs/auth.md) · [Phòng học nhiều ngày](docs/long-sessions.md)
- [Ghi hình](docs/recording.md) · [Khắc phục sự cố](SUPPORT.md) · [Báo lỗi bảo mật riêng tư](SECURITY.md)
- [Kiểm tra phát hành và tình trạng đánh giá (ảnh đã ký và SBOM dự kiến cho bản 1.0; hiện chưa có ảnh đã ký, chưa kiểm thử xâm nhập độc lập)](docs/release-security.md#tiếng-việt)
- [Giấy phép MIT](LICENSE) · [Ưu tiên phát triển](ROADMAP.md#vi) · [Lịch sử thay đổi](CHANGELOG.md)
