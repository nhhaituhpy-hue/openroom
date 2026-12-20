# TURN tự quản (tùy chọn)

[English](turn.md) · [Triển khai](deployment.md)

Mặc định không dùng STUN/TURN. Nếu mạng chặn luồng trực tiếp, bật profile `turn` **trên máy Linux chạy SFU**. Không dùng dịch vụ công cộng hoặc tự dò IP. Vẫn cần HTTPS/WSS. TURN thấy IP và thời điểm kết nối. `relay` thay địa chỉ nguồn mà SFU thấy trên đường truyền media, không giấu IP với máy chủ web. WebRTC mã hóa đến SFU, không mã hóa đầu cuối giữa người tham gia.

## Bật dịch vụ

1. Dùng `.env` của bản triển khai, **không** dùng bản thử. Đặt `ANNOUNCED_IP` là IPv4 công khai của máy. Nếu dùng NAT 1:1, đặt `TURN_LISTEN_IP` là IPv4 thực trên card mạng (Compose cũng dùng IP này cho RTC nếu không đặt `RTC_BIND_IP`), chuyển tiếp nguyên số cổng và kiểm tra máy truy cập được chính IP công khai của SFU (hairpin NAT). Nếu không, dùng máy TURN riêng do bạn quản lý. Đồng bộ đồng hồ.
2. Tạo khóa **một lần** trong phiên shell riêng, tắt truy vết lệnh, không thêm khóa trùng. Bảo vệ `.env`, bản sao lưu và quyền truy cập Docker. Không in cấu hình Compose đã thay biến, ghi nhật ký nội dung báo hiệu hoặc dùng biến `VITE_`.

```sh
chmod 600 .env
printf '\nTURN_SHARED_SECRET=%s\n' "$(openssl rand -hex 32)" >> .env
```

3. Không đặt `TURN_URLS`, `STUN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`. Tùy chọn `TURN_TTL_SECONDS=3600` (số nguyên 300–3600); `ICE_TRANSPORT_POLICY=all` cho phép cả trực tiếp và qua TURN, `relay` chỉ qua TURN, **không** tự chuyển về trực tiếp. Cấu hình thiếu hoặc chính sách sai sẽ chặn khởi động. Khóa bật chức năng cấp thông tin xác thực; phải bật thêm profile để chạy coturn. Cấu hình trong `.env`, tránh biến shell ghi đè.

```sh
docker compose --profile turn config --quiet
docker compose --profile turn up -d --build --wait
docker compose --profile turn ps
```

## Tường lửa: cấu hình ở cả hai lớp

Áp dụng từng dòng ở **cả bảng điều khiển đám mây** (security group, ACL) **và máy chủ** (UFW/iptables hoặc nftables). Cho phép lưu lượng phản hồi và UDP đi từ cổng relay tới cổng media SFU. Giới hạn nguồn khi có thể. Kiểm tra NAT và chuyển tiếp Docker: cổng SFU do Docker công bố có thể bỏ qua UFW INPUT; áp dụng quy tắc ở `DOCKER-USER` hoặc chuỗi chuyển tiếp tương đương. coturn dùng mạng host, không ánh xạ cổng Docker.

| Cổng đích chiều vào | Giao thức | Nguồn / mục đích |
|---|---|---|
| 443; 80 chỉ khi cần | TCP | Trình duyệt tới proxy HTTPS; chuyển hướng/cấp chứng chỉ |
| 3478 | UDP **và** TCP | Trình duyệt tới coturn; TCP ở đây không phải TLS |
| 50000–50255 | UDP | SFU tới cổng relay của coturn; chỉ cho phép IP nguồn thực của SFU |
| `RTC_MIN_PORT`–`RTC_MAX_PORT` (Compose mặc định 52400–52431) | UDP **và** TCP | Media trực tiếp và từ relay tới SFU; nếu chỉ dùng relay thì giới hạn nguồn là relay |

Các dải cổng phải còn trống và không chồng nhau. Không mở 5349 (không có TURN TLS/DTLS), CLI hoặc cổng Node 3000. coturn chỉ cho phép IP SFU đã công bố, **không** giới hạn theo cổng đích; giới hạn UDP đi từ relay tới dải RTC của SFU và cô lập các dịch vụ khác. Dự trù băng thông và cổng: tối đa 256 lượt cấp phát đồng thời, 8 cho mỗi tên xác thực; mỗi trình duyệt có thể cần nhiều lượt. Không phải cam kết cho 256 người. Chỉ gửi liên kết mời cho người tin cậy.

## Kiểm tra, bảo trì và tắt

- Dùng hai trình duyệt từ mạng khác với `relay`. Xác nhận đường truyền **được chọn** là `relay`, số khung hình giải mã và năng lượng âm thanh nhận được tăng. Thử lại khi chặn UDP phía trình duyệt. Trang web hoạt động chưa chứng minh media đi qua. Với TTL 300 giây, đợi quá hạn trước khi bật mic trên kết nối đang chờ, rồi thử nghỉ và tiếp tục. Không công khai dữ liệu WebRTC thô.
- Người đã vào phòng nhận thông tin TURN REST tạm thời riêng cho mỗi kết nối, không nhận khóa chung. Trình duyệt cập nhật sau nửa thời hạn để dùng cho lần cấp phát sau, không khởi động lại media đang chạy. Tab ngủ có thể trễ; kết nối lại nếu cần. Đóng kết nối dừng gia hạn nhưng thông tin đã cấp vẫn có thể dùng tới khi hết hạn. Hết hạn không nhất thiết ngắt luồng đang chạy.
- Đổi khóa giữa các buổi: thay bằng 32 byte ngẫu nhiên mới (64 ký tự hex), tạo lại **cả** server và coturn bằng `docker compose --profile turn up -d --force-recreate`, tải lại trang. Khi nâng cấp nhớ dùng profile. Để tắt, chạy `docker compose --profile turn stop coturn`, bỏ cấu hình TURN và `relay`, tạo lại server rồi đóng cổng TURN.
- Nếu dùng coturn riêng, không bật profile. Đặt `TURN_URLS` gồm các địa chỉ `turn:` hoặc `turns:` cách nhau bằng dấu phẩy và cùng khóa REST ở hai máy. Cấu hình cũ dùng cặp `TURN_USERNAME` + `TURN_CREDENTIAL` **thay cho** khóa và TTL; trình duyệt đọc và dùng lại được cặp này. Chỉ dùng máy do bạn quản lý; không thể xác minh quyền sở hữu qua URL.
