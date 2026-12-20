# OpenRoom

**v1.0.0-beta.1** · [Lộ trình phát triển](ROADMAP.md#vi) · [Video hướng dẫn](site/walkthrough.mp4) · [Góp ý bản thử](https://github.com/nhhaituhpy-hue/openroom/issues/3)

[English](README.md) · [Triển khai máy chủ (beta, chưa kiểm thử xâm nhập độc lập)](docs/deployment.md) · [Kết quả kiểm thử](docs/distributed-qa.md) · [Đóng góp](CONTRIBUTING.md)

OpenRoom là phần mềm họp và dạy học trực tuyến chạy trên máy chủ của bạn. Giáo viên đăng nhập bằng mã gửi qua email, tạo phòng và gửi liên kết cho học viên. Học viên không cần tài khoản. Mọi người có thể nghe, xem, nhắn tin và giơ tay. Khi giáo viên duyệt, học viên tự bật mic hoặc camera.

Khi nghỉ trưa hoặc học tiếp vào hôm sau, cả lớp dùng lại liên kết cũ. Thao tác **Tạm nghỉ** dừng đồng hồ, ghi hình và kết nối âm thanh, hình ảnh. Giờ hẹn hiển thị theo múi giờ của từng người. Chỉ chủ phòng mới có thể tiếp tục buổi học. Mic và camera không tự bật lại.

**GPT hỗ trợ viết mã. Bạn làm chủ lớp học.**

OpenRoom là dự án mã nguồn mở độc lập. Chúng tôi dùng các mô hình GPT của OpenAI để viết mã, kiểm thử và soạn hướng dẫn song ngữ. Bạn có thể tự mở lớp mà không cần tài khoản hay khóa API của OpenAI.

## Dùng thử trên một máy tính

Cần Git, Docker Engine 28 trở lên có Compose và trình duyệt Chrome hoặc Chromium. Bản thử dùng container Linux, không cần tên miền hay tài khoản gửi email.

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose -f compose.demo.yaml up -d --build --wait
```

**Chỉ dùng trên máy cá nhân đáng tin cậy.** Bản thử giới hạn tám người, dùng vùng dữ liệu riêng và chỉ mở cổng trên `127.0.0.1`. API trả thẳng mã đăng nhập và trình duyệt tự điền mã. Không công khai bản này qua proxy hay đường hầm mạng.

1. Vào [trang thiết lập](http://127.0.0.1:8080/admin), chọn **VI**. Dùng email `teacher@example.test`, tên miền cho phép `example.test`, để trống phần cấu hình gửi email. Chọn **Lưu & hoàn tất**. Nếu đã thiết lập, bỏ qua bước này và dùng tài khoản ban đầu.
2. Mở [Host (Giáo viên)](http://127.0.0.1:8080/?tab=host), nhập email trên và bấm **Gửi mã OTP**. Xác nhận mã được điền tự động. Bản thử không gửi email.
3. Chọn **Cuộc họp mới**, bật camera và sao chép liên kết mời. Mở cửa sổ ẩn danh trên **cùng máy**, dán liên kết, nhập tên học viên rồi vào phòng. Nên dùng tai nghe để tránh tiếng vọng.
4. Học viên bấm **Xin phát biểu**. Giáo viên mở **Mọi người** và bấm **Duyệt**. Học viên tự bật mic. Thử **Tạm nghỉ** rồi **Tiếp tục họp**.

Kiểm tra [tình trạng máy chủ](http://127.0.0.1:8080/health). Để dừng bản thử mà vẫn giữ dữ liệu:

```sh
docker compose -f compose.demo.yaml down
```

## Khi mời người ở nơi khác

Dùng [hướng dẫn triển khai](docs/deployment.md) và tệp `docker-compose.yml` riêng, không dùng bản thử. Cần HTTPS, địa chỉ IP mà người tham gia truy cập được, cổng WebRTC cho cả UDP và TCP, cùng máy chủ SMTP riêng (ưu tiên), hoặc Resend chỉ khi không đặt SMTP. Hoàn tất thiết lập quản trị trước khi cho phép truy cập công khai. Kiểm tra mic và camera từ mạng khác, không chỉ kiểm tra trang đăng nhập.

Nếu mạng hạn chế kết nối trực tiếp, xem [cách bật TURN tự quản và mở cổng tường lửa](docs/turn.vi.md). Mặc định không dùng STUN/TURN công cộng. TURN tự quản đã cấu hình được nhưng chưa thử trên NAT công cộng hay mạng trường thật.

Tệp JSON có quyền `0600` lưu mã mời, lịch sử phòng và cấu hình. Bản chụp JSON cũ có thể còn chứa khóa dịch vụ, hãy thay khóa khi nâng cấp như mục dưới. OTP và phiên đăng nhập chỉ nằm trong bộ nhớ và hết hiệu lực khi khởi động lại.

**Trước khi nâng cấp:** Dừng máy chủ, sao lưu mã hóa `.env` và `data/`. Đặt `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` và `FROM_EMAIL` trong môi trường máy chủ; chỉ dùng `RESEND_API_KEY` khi không đặt `SMTP_HOST`. Lần khởi động đầu tiên sẽ xóa thông tin xác thực cũ khỏi JSON. Hãy thay khóa cũ, thu hồi quyền Google cũ và đăng nhập lại. Để xuất bản ghi, đặt `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_VAULT_KEY` (32 byte ngẫu nhiên, 64 ký tự hex) rồi kết nối lại trong `/admin`. Giữ khóa riêng với `data/drive.vault` đã mã hóa. Hoặc đặt `DRIVE_SERVICE_ACCOUNT` (JSON một dòng) và lưu ID thư mục trong `/admin`. Khi cần quay lại phiên bản trước, dừng máy chủ và khôi phục bản sao lưu tương thích trong môi trường riêng. [Chi tiết](docs/auth.md#upgrading-an-existing-installation).

Bản ghi lưu trên đĩa và có thể sao chép sang Google Drive nếu quản trị viên kết nối dịch vụ. Mặc định, WebRTC chỉ mã hóa đường truyền đến máy chủ trung chuyển. Khi lên lịch, có thể bật [mã hóa đầu cuối âm thanh và hình ảnh (beta)](docs/e2ee.md#vi): chỉ trên trình duyệt Chromium, chỉ tiếng và hình. Tin nhắn chat không được mã hóa đầu cuối, không có forward secrecy, và việc cấm ghi hình cùng kiểm tra sai khóa chỉ do client thực thi, máy chủ không chặn. Chỉ gửi liên kết mời cho người được phép vào phòng.

## Quy mô và giới hạn

Trong [thử nghiệm 31 trình duyệt](docs/distributed-qa.md), cả 30 khách nhận được tiếng và hình của chủ phòng. Khi tất cả cùng phát, máy khách đạt 100% CPU và tín hiệu âm thanh đo được không đều. Khi chỉ ba người phát biểu, kết quả ổn định hơn. Đây là thử nghiệm dùng thiết bị ảo, không phải số người dùng thực tế.

Mặc định, mỗi người nhận tối đa ba nguồn tiếng và sáu camera, cộng với màn hình chia sẻ. `MAX_PEERS_PER_ROOM=500` là giới hạn cấu hình, không phải cam kết tải. Hãy [đo trên máy chủ của bạn](docs/load-testing.md) trước khi tổ chức lớp đông người.

- [Hướng dẫn buổi học đầu tiên](docs/getting-started.md) · [Phân quyền](docs/auth.md) · [Phòng học nhiều ngày](docs/long-sessions.md)
- [Ghi hình](docs/recording.md) · [Khắc phục sự cố](SUPPORT.md) · [Báo lỗi bảo mật riêng tư](SECURITY.md)
- [Kiểm tra phát hành và tình trạng đánh giá (ảnh đã ký và SBOM dự kiến cho bản 1.0; hiện chưa có ảnh đã ký, chưa kiểm thử xâm nhập độc lập)](docs/release-security.md#tiếng-việt)
- [Giấy phép MIT](LICENSE) · [Ưu tiên phát triển](ROADMAP.md#vi) · [Lịch sử thay đổi](CHANGELOG.md)
