# Bảo vệ lối vào phòng

Các giới hạn giúp giảm yêu cầu xin vào lặp lại. Chúng **không** chống được mọi cuộc tấn công mạng, xác minh danh tính hay thay thế việc giữ kín mã mời.

## Trong cuộc họp

- Nếu lộ mã, vào **Mọi người → Ngưng nhận thêm người vào**. Thao tác này hủy hàng chờ và chặn khách kết nối lại, nhưng không ngắt người đang họp. Đổi liên kết trên Trang chủ, gửi riêng mã mới rồi mở lại. Đừng duyệt chỉ dựa vào tên hiển thị.
- Nếu gặp thông báo giới hạn, hãy đợi trước khi thử lại. Thử liên tục có thể khiến thời gian chờ lâu hơn. Người dùng chung mạng trường học hoặc văn phòng có thể được tính là một nguồn. Chủ phòng nên đăng nhập trước khi đón khách.

## Cài đặt

Không cần tài khoản hoặc dịch vụ bên ngoài. Dùng proxy web đi kèm và không công khai cổng Node. Nếu cần lọc thêm, đặt quy tắc tại cổng web công khai, không áp vào cổng âm thanh và hình ảnh. Không tin địa chỉ do khách tùy ý khai báo. Kiểm tra cách proxy nhận diện mạng dùng chung trước khi hạ ngưỡng.

Bộ đếm và giới hạn ngắn hạn nằm trong từng tiến trình máy chủ, khởi động lại sẽ đặt lại. Giới hạn của ứng dụng không bảo vệ được đường truyền đã quá tải. Khi mở ra Internet, cần chuẩn bị riêng băng thông và biện pháp lọc từ phía nhà cung cấp.

## Xác minh khách

Mặc định là **Tự động**. Khi một phòng nhận nhiều yêu cầu trong thời gian ngắn, khách mới có thể cần xác minh trước khi vào hàng chờ hoặc vào phòng. **Luôn bật** kiểm tra mọi khách. **Tắt** bỏ bước xác minh nhưng không vô hiệu hóa các giới hạn độc lập. Chủ phòng vẫn dùng phiên đăng nhập. Khách kết nối lại có thể cần xác minh lần nữa. Xác minh không thay thế quyền duyệt và không bật thiết bị.

ALTCHA chạy tại chỗ qua HTTPS (hoặc localhost khi phát triển), không cần tài khoản bên ngoài. Trình duyệt của khách thực hiện một phép tính nên thiết bị chậm có thể cần thêm thời gian. Hãy cho phép JavaScript và Web Worker. Nếu hết hạn, hủy và thử lại. Phép tính làm tăng chi phí gửi yêu cầu tự động, không bảo đảm khách là người thật.

Cloudflare Turnstile là tùy chọn. Đăng ký tên miền truy cập, dùng tiện ích riêng và giữ khóa bí mật trên máy chủ. Chỉ khi chọn Turnstile và cần xác minh, trình duyệt mới liên hệ Cloudflare. Cloudflare nhận thông tin kết nối và trình duyệt; hãy xem xét yêu cầu riêng tư trước khi bật. Máy chủ kiểm tra kết quả qua Siteverify. Nếu không xác minh được, lượt vào cần kiểm tra sẽ bị từ chối; quản trị viên có thể chuyển về ALTCHA. Không đưa khóa vào liên kết, nhật ký hay ảnh chụp.

Dùng cặp khóa thật của tiện ích đã đăng ký đúng tên miền. Khóa thử công khai của Cloudflare hiển thị được tiện ích nhưng phản hồi mẫu không khớp tên miền, hành động và mã xác minh mà máy chủ yêu cầu. Chọn Turnstile nghĩa là tin cậy mã bên thứ ba trên cùng tên miền. Nếu không phù hợp, dùng ALTCHA. Sao lưu đồng thời `protection-settings.vault` và `protection-settings.key` trong thư mục `data/` và giữ kín bản sao.

## Điều khiển

Trong trang quản trị, mở phần bảo vệ phòng. Xem tổng số lượt từ lúc khởi động rồi chỉnh giới hạn hành vi và chế độ xác minh. Nên bắt đầu với mặc định. Thử với nhóm dùng chung mạng trước khi hạ ngưỡng. Giữ ngưỡng cảnh báo trong mười giây thấp hơn giới hạn mỗi phút của phòng. Với Turnstile, nhập cả khóa trang và khóa bí mật. Khóa bí mật đã lưu sẽ không hiện lại. Lưu rồi thử bằng cửa sổ riêng tư mới trước khi gửi lời mời. Giữ một phiên quản trị để có thể sửa cấu hình.

Ở chế độ **Tự động**, chủ phòng có thể bật **Mọi người → Xác minh mọi khách mới** cho phòng đang hoạt động. Chỉ các lượt xin vào mới cần xác minh; người đang đợi vẫn ở hàng chờ. Tắt để trở lại tự động. Chủ phòng không thể thay đổi chính sách Tắt hay Luôn bật do quản trị viên đặt. Cảnh báo gộp các lượt bất thường, không kết luận một người là bot. Để chặn toàn bộ khách mới, dùng **Ngưng nhận thêm người vào**.
