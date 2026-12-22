# Tài khoản và bộ phận

Trong trang quản trị, tạo bộ phận và cấp tài khoản riêng cho từng chủ phòng. Người phụ trách có thể quản lý các phòng thông thường trong bộ phận. Không cần máy chủ email.

## Tổ chức buổi họp đầu tiên

1. Đăng nhập `/admin`, mở **Tài khoản & Bộ phận**. Tạo bộ phận, ví dụ *Kỹ thuật*. Mỗi người có một tài khoản thuộc một bộ phận. Không dùng chung mật khẩu.
2. Nhập họ tên, email đăng nhập và chọn vai trò. Chỉ chọn **Phụ trách bộ phận** nếu người đó cần điều phối phòng của đồng nghiệp. Sao chép liên kết kích hoạt và chuyển riêng cho đúng người qua kênh tin cậy. Sau khi sao chép, bấm **Đóng**, dấu **×** hoặc phím **Esc**. Liên kết vẫn có hiệu lực nhưng không thể xem lại trong trang quản trị. Không gửi vào nhóm, ảnh chụp hay lịch. OpenRoom không tự gửi thư kích hoạt.
3. Người nhận mở liên kết trong trình duyệt riêng, đặt mật khẩu duy nhất rồi đăng nhập ở thẻ **Chủ phòng** (`/?tab=host`). Trong `/home`, chọn **Tạo phòng** hoặc lên lịch. Chỉ chia sẻ liên kết khách hoặc QR, không gửi liên kết kích hoạt. Khách không cần tài khoản.
4. Nếu muốn chỉ những người được cấp tài khoản mới có quyền tổ chức, bật chế độ giới hạn tài khoản. Trước khi bật, kiểm tra danh sách người đang dùng OTP/SSO: người chưa được cấp tài khoản sẽ mất quyền chủ phòng. Thử bằng hai bộ phận trước khi áp dụng rộng rãi.

## Vòng đời tài khoản

- Mặc định giữ cách đăng nhập theo tên miền hiện có. Tài khoản được cấp riêng có thể đăng nhập bằng mật khẩu dù chưa cấu hình SMTP. Việc đặt mật khẩu không xác minh quyền sở hữu hộp thư. Không cấp lại cùng email cho người khác. Không tự chuyển các phòng cũ theo tên miền.
- Liên kết kích hoạt dùng một lần, có hạn 24 giờ. Nếu bỏ lỡ hoặc gửi nhầm, khóa tài khoản và cấp lại liên kết sau khi xác minh người nhận. Đặt lại mật khẩu làm mất hiệu lực phiên cũ. Thu hồi phiên dùng khi mất thiết bị; khóa tài khoản khi nhân sự nghỉ việc. Vô hiệu hóa bộ phận chặn tài khoản thuộc bộ phận đó, không xóa lịch hoặc bản ghi.
- OTP và đăng nhập qua tổ chức vẫn cần cấu hình tương ứng. Khóa tài khoản không cho phép chuyển sang đường đăng nhập khác để giữ quyền chủ phòng. Quyền khách theo lời mời là độc lập: nếu cần, đổi mã mời hoặc ngưng nhận khách.

## Phạm vi và bàn giao

Chủ phòng quản lý phòng mình tạo. Người phụ trách có thể điều phối các phòng thông thường của bộ phận, gồm đổi lời mời, chỉnh giờ và thời lượng buổi riêng, duyệt khách và hủy phòng. Phòng có mã hóa đầu cuối không được chia sẻ cho người phụ trách chỉ vì vai trò. Quyền này không mở thư viện bản ghi, báo cáo quản trị, tóm tắt AI, cấu hình hệ thống hoặc khóa API. Lịch công khai không cấp quyền tham gia.

Quản trị viên có thể bàn giao từng phòng riêng thông thường cho tài khoản đã kích hoạt cùng bộ phận. Kết thúc cuộc họp trước; không bàn giao khi đang có người trong phòng hoặc đang tạm nghỉ. Kiểm tra người nhận, xác nhận, rồi đăng nhập bằng tài khoản mới để đối chiếu. Nếu giao diện báo dữ liệu đã thay đổi, tải lại danh sách trước khi thử lại. Kiểm tra lịch sử quản lý và đổi lời mời nếu cần.

[Cách đăng nhập](auth.md) · [Hướng dẫn sử dụng](usage.vi.md) · [Bảo vệ phòng](protection.vi.md)
