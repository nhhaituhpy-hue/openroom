# Cài OpenRoom trong năm phút

[English](install.md) · [Hướng dẫn sử dụng](usage.vi.md) · [Đã có phòng? Xem cách nâng cấp](auth.md#nang-cap)

Thử họp với hai cửa sổ trình duyệt trên **cùng một máy tính riêng**. Bạn cần Git, Docker Engine 28 trở lên với Compose 2.24 trở lên (container Linux) và trình duyệt Chromium hoặc Chrome. Không cần tên miền, tệp `.env` hay dịch vụ gửi thư. Lần tải và dựng đầu tiên có thể lâu hơn nếu mạng chậm.

## Khởi động

```sh
git clone https://github.com/nhhaituhpy-hue/openroom.git
cd openroom
docker compose up
```

Giữ cửa sổ lệnh mở. Khi giao diện đã khởi động, vào [http://localhost:8088](http://localhost:8088) và chọn **VI**. Nếu trang chưa hiện, kiểm tra [tình trạng máy chủ](http://localhost:8088/health) xem có `ok: true` chưa. Mặc định chỉ máy này truy cập được các cổng web và âm thanh, hình ảnh.

## Thiết lập một lần

**Hãy thiết lập ngay sau khi triển khai.** Người hoàn tất bước này đầu tiên sẽ trở thành quản trị viên. Sau đó, trình thiết lập đóng vĩnh viễn. Không cần SSH, WireGuard hoặc IP cố định. Giới hạn theo IP, VPN và khóa bằng biến môi trường là [tùy chọn nâng cao](deployment.md#setup-window).

Khi chưa có tài khoản quản trị, trang `/` tự chuyển đến `/admin`.

1. **Tạo tài khoản quản trị.** Nhập tên, địa chỉ email bạn quản lý và mật khẩu riêng dài 15–128 ký tự, trong đó có ít nhất 6 ký tự khác nhau. Lưu mật khẩu trong trình quản lý mật khẩu rồi chọn **Tạo tài khoản và tiếp tục**. Email là tên đăng nhập, không cần xác minh hộp thư. Bạn đăng nhập ngay, không phải chờ mã OTP.
2. **Gửi email (không bắt buộc).** Chọn **Bỏ qua, cấu hình sau** để họp ngay hoặc **Cấu hình email trong Cài đặt** để dùng SMTP hay Resend. Sau này bạn có thể gửi thử, tắt gửi thư hoặc chọn tên miền được phép tạo phòng trong trang quản trị.

## Thử họp

Trong `/admin`, giữ phòng chờ đang bật rồi chọn **Tạo phòng**. Hệ thống tự tạo liên kết mời khách và mã QR. Chọn **Sao chép liên kết** hoặc **Tải ảnh PNG**, rồi **Vào với vai trò chủ phòng**. Mở cửa sổ ẩn danh trên cùng máy và dán **liên kết mời khách**, không sao chép địa chỉ của chủ phòng. Nếu quét mã QR chứa `localhost` bằng điện thoại, điện thoại sẽ tìm máy chủ trên chính nó.

Nhập tên khách và xin vào phòng. Ở cửa sổ chủ phòng, kiểm tra số người chờ rồi mở **Mọi người** để duyệt. Bật camera của chủ phòng và kiểm tra xem khách có thấy hình không. Nếu bật chế độ giảm chuyển động, hãy kiểm tra hình trực tiếp thay vì chờ hiệu ứng TV. Ban đầu khách chỉ nghe và xem. Khách giơ tay, chủ phòng duyệt phát biểu rồi khách tự bật mic. Nên dùng tai nghe để tránh tiếng vọng. [Điều khiển cuộc họp](usage.vi.md#classroom)

Để thử **Ngưng nhận thêm người vào**, bật nút trong **Mọi người** rồi mở liên kết và thử tham gia từ cửa sổ riêng tư mới. Kiểm tra chủ phòng không nhận thông báo xin vào rồi tắt nút này.

[Tài khoản và bộ phận](departments.vi.md) — Trong trang quản trị, tạo bộ phận và cấp tài khoản riêng cho từng chủ phòng. Người phụ trách có thể quản lý các phòng thông thường trong bộ phận. Không cần máy chủ email.

[Bảo vệ phòng](protection.vi.md) — Giới hạn lượt truy cập giúp giảm yêu cầu vào phòng dồn dập. Chế độ tự động dùng ALTCHA tự host. Có thể chọn Cloudflare Turnstile. Xem thống kê và cấu hình bảo vệ trong trang quản trị, hoặc yêu cầu xác minh mọi khách mới trong Mọi người.

Nhấn `Ctrl+C` trong cửa sổ lệnh để dừng. Chạy lại `docker compose up` trong cùng thư mục rồi đăng nhập tại `/admin` bằng email và mật khẩu. Giữ nguyên và bảo vệ thư mục `./data` chứa tài khoản quản trị và các phòng.

## Sau buổi họp đầu tiên

Mở [hướng dẫn sử dụng](usage.vi.md) để [lên lịch](usage.vi.md#schedule), [quản lý lời mời](usage.vi.md#invites) hoặc [ghi và xem lại bài giảng](usage.vi.md#record). [Email và đăng nhập qua tổ chức](usage.vi.md#accounts), [lưu lên Drive](usage.vi.md#drive) và [MCP](usage.vi.md#mcp) đều là tùy chọn, không cần cho buổi họp đầu tiên.

## Khi không thiết lập được

- **Hết giờ?** Thời hạn 15 phút tính từ lần khởi động máy chủ đầu tiên, không phải từ lúc mở trang. Khởi động lại không gia hạn. Chỉ khi chưa từng có tài khoản quản trị, hãy [mở lại thời hạn](deployment.md#setup-window). Không xóa dữ liệu để lấy lại quyền truy cập.
- **Đã có tài khoản quản trị?** Đăng nhập tại `/admin`. Nếu máy cũ bất ngờ hiện trang thiết lập, hãy cô lập máy chủ và kiểm tra thư mục dữ liệu đã gắn thay vì tạo tài khoản quản trị mới.
- **Cổng đang được dùng?** Dừng dịch vụ trùng cổng nếu bạn quản lý nó hoặc [đổi cổng](deployment.md#ports). Nếu chỉ đổi cổng web, trong shell POSIX chạy `HTTP_PORT=127.0.0.1:8090 docker compose up` rồi mở `http://localhost:8090`.

Để mời người dùng thiết bị khác, hãy [cấu hình HTTPS và cổng truyền âm thanh, hình ảnh](deployment.md#trien-khai). Lấy liên kết và mã QR từ địa chỉ HTTPS chính thức, không lấy từ localhost.

## Tóm tắt bằng OpenAI API (tùy chọn)

Không cần OpenAI để sử dụng OpenRoom. Nếu có sự đồng ý xử lý âm thanh qua dịch vụ bên ngoài, quản trị viên có thể nhập khóa riêng tại `/admin`, chọn giới hạn thời lượng, rồi mở **Thư viện bản ghi** để tóm tắt từng phiên học hoặc họp. Mặc định tắt, có phí API. [Cài đặt, sử dụng và xóa bản tóm tắt](ai-summary.vi.md).
