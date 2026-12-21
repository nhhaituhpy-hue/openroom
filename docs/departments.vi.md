# Tài khoản và bộ phận

Cấp tài khoản cá nhân cho người tổ chức mà không chia sẻ mật khẩu quản trị. Không bắt buộc cấu hình email. Giao diện quản lý sẽ được bổ sung sau.

## Vòng đời tài khoản

- Mặc định giữ cách đăng nhập theo tên miền hiện có. Tài khoản được cấp riêng có thể đăng nhập bằng mật khẩu dù chưa cấu hình SMTP. Việc đặt mật khẩu không xác minh quyền sở hữu hộp thư. Không cấp lại cùng email cho người khác. Không tự chuyển các phòng cũ theo tên miền.
- Liên kết kích hoạt dùng một lần, có hạn 24 giờ. Nếu bỏ lỡ hoặc gửi nhầm, khóa tài khoản và cấp lại liên kết sau khi xác minh người nhận. Đặt lại mật khẩu làm mất hiệu lực phiên cũ. Thu hồi phiên dùng khi mất thiết bị; khóa tài khoản khi nhân sự nghỉ việc. Vô hiệu hóa bộ phận chặn tài khoản thuộc bộ phận đó, không xóa lịch hoặc bản ghi.
- OTP và đăng nhập qua tổ chức vẫn cần cấu hình tương ứng. Khóa tài khoản không cho phép chuyển sang đường đăng nhập khác để giữ quyền chủ phòng. Quyền khách theo lời mời là độc lập: nếu cần, đổi mã mời hoặc ngưng nhận khách.

[Cách đăng nhập](auth.md) · [Hướng dẫn sử dụng](usage.vi.md) · [Bảo vệ phòng](protection.vi.md)
