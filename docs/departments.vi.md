# Tài khoản và bộ phận

Chủ phòng quản lý phòng mình tạo. Người phụ trách có thể điều phối phòng thông thường của bộ phận, không được quản trị hệ thống. Giao diện quản lý sẽ được bổ sung sau.

## Vòng đời tài khoản

- Mặc định giữ cách đăng nhập theo tên miền hiện có. Tài khoản được cấp riêng có thể đăng nhập bằng mật khẩu dù chưa cấu hình SMTP. Việc đặt mật khẩu không xác minh quyền sở hữu hộp thư. Không cấp lại cùng email cho người khác. Không tự chuyển các phòng cũ theo tên miền.
- Liên kết kích hoạt dùng một lần, có hạn 24 giờ. Nếu bỏ lỡ hoặc gửi nhầm, khóa tài khoản và cấp lại liên kết sau khi xác minh người nhận. Đặt lại mật khẩu làm mất hiệu lực phiên cũ. Thu hồi phiên dùng khi mất thiết bị; khóa tài khoản khi nhân sự nghỉ việc. Vô hiệu hóa bộ phận chặn tài khoản thuộc bộ phận đó, không xóa lịch hoặc bản ghi.
- OTP và đăng nhập qua tổ chức vẫn cần cấu hình tương ứng. Khóa tài khoản không cho phép chuyển sang đường đăng nhập khác để giữ quyền chủ phòng. Quyền khách theo lời mời là độc lập: nếu cần, đổi mã mời hoặc ngưng nhận khách.

## Phạm vi và bàn giao

Chủ phòng quản lý phòng mình tạo. Người phụ trách có thể điều phối các phòng thông thường của bộ phận, gồm đổi lời mời, chỉnh giờ và thời lượng buổi riêng, duyệt khách và hủy phòng. Phòng có mã hóa đầu cuối không được chia sẻ cho người phụ trách chỉ vì vai trò. Quyền này không mở thư viện bản ghi, báo cáo quản trị, tóm tắt AI, cấu hình hệ thống hoặc khóa API. Lịch công khai không cấp quyền tham gia.

Quản trị viên có thể bàn giao từng phòng riêng thông thường cho tài khoản đã kích hoạt cùng bộ phận. Kết thúc cuộc họp trước; không bàn giao khi đang có người trong phòng hoặc đang tạm nghỉ. Kiểm tra người nhận, xác nhận, rồi đăng nhập bằng tài khoản mới để đối chiếu. Nếu giao diện báo dữ liệu đã thay đổi, tải lại danh sách trước khi thử lại. Kiểm tra lịch sử quản lý và đổi lời mời nếu cần.

[Cách đăng nhập](auth.md) · [Hướng dẫn sử dụng](usage.vi.md) · [Bảo vệ phòng](protection.vi.md)
