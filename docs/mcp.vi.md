# Kết nối AI Agent với OpenRoom

[English](mcp.md) · [Cài trong 5 phút](install.vi.md) · [Triển khai máy chủ](deployment.md#trien-khai)

OpenRoom có sẵn **Streamable HTTP** tại `/mcp`, dùng [SDK TypeScript chính thức](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28.html). Hỗ trợ giao thức 2026-07-28 và kết nối kiểu 2025 không lưu phiên MCP. Không cần chạy thêm dịch vụ hay cài gói stdio. Chọn ứng dụng có thể gửi khóa Bearer trong mỗi yêu cầu. Đây là khóa do quản trị viên tạo, không phải OAuth hay tài khoản trình duyệt. Ứng dụng chỉ hỗ trợ OAuth hoặc stdio không kết nối trực tiếp được.

## 1. Tạo khóa

1. **Mở web ngay sau khi triển khai.** Người hoàn tất bước đầu tiên sẽ trở thành quản trị viên. Trình thiết lập sau đó đóng vĩnh viễn. Không cần VPN, IP cố định, mã SSH hay dịch vụ gửi thư. Có thể bỏ qua email.
2. Cùng máy: dùng `http://localhost:8088/mcp`. Để kết nối từ xa, đặt `MCP_PUBLIC_ORIGIN=https://room.example.com` trong môi trường **máy chủ** (thay bằng địa chỉ HTTPS của bạn, không thêm đường dẫn hoặc dấu `/` cuối), rồi tạo lại dịch vụ với các profile Compose cũ. Biến này **chỉ cần cho MCP từ xa**, không phải cho bước tạo tài khoản. Proxy HTTPS phải giữ `Host`, `Authorization`, `Accept`, `Content-Type`, `MCP-Protocol-Version`, `Mcp-Method`, `Mcp-Name`. Tắt bộ đệm luồng, cache và ghi nhật ký nội dung yêu cầu. Không mở cổng Node nội bộ. Nếu có `Origin` không khớp, yêu cầu bị từ chối. Khi không đặt biến trên chỉ dùng được địa chỉ cục bộ. Mã QR chứa localhost không dùng được trên điện thoại khác.
3. Đăng nhập `/admin` → **Cài đặt → Khóa API → Tạo khóa API**. Đặt tên, ví dụ `Trợ lý lớp học`, chọn quyền tối thiểu và thời hạn ngắn (1–365 ngày). Mỗi agent nên có một khóa riêng. Chọn **Tạo khóa**. Sao chép và lưu ngay vào nơi quản lý bí mật của ứng dụng trước khi chuyển thẻ hoặc đóng. Khóa chỉ hiện một lần. Không đưa khóa vào chat, mã nguồn, URL, lịch sử lệnh, ảnh chụp hay tên phòng.
4. Chọn **Làm mới** để xem lần dùng cuối và hoạt động gần đây. Xoay khóa làm khóa cũ mất hiệu lực ngay, giữ nguyên quyền và hạn dùng. Cập nhật khóa mới ở ứng dụng. Thu hồi để dừng truy cập. Nếu mất phản hồi, kiểm tra danh sách trước khi thử lại. Nếu lộ cả liên kết khách, cần đổi mã mời riêng. Thu hồi khóa không hoàn tác việc đã thực hiện.

## 2. Cấu hình ứng dụng

[Codex](https://developers.openai.com/codex/mcp): dùng trình quản lý bí mật để cấp biến `OPENROOM_API_KEY` chứa khóa gốc, **không** gồm chữ `Bearer`. Trong `~/.codex/config.toml`:

```toml
[mcp_servers.openroom]
url = "https://room.example.com/mcp"
bearer_token_env_var = "OPENROOM_API_KEY"
```

[VS Code](https://code.visualstudio.com/docs/copilot/reference/mcp-configuration): dùng `mcp.json` cấp người dùng. Khởi động kết nối và nhập khóa gốc vào hộp thoại ẩn ký tự, không dán vào tệp:

```json
{
  "inputs": [{"type":"promptString","id":"openroom-key","description":"Khóa API OpenRoom","password":true}],
  "servers": {"openroom":{"type":"http","url":"https://room.example.com/mcp","headers":{"Authorization":"Bearer ${input:openroom-key}"}}}
}
```

Ứng dụng khác: chọn HTTP, nhập địa chỉ MCP và cấu hình `Authorization: Bearer <khóa>` trong vùng lưu thông tin xác thực. Thử với khóa chỉ đọc: “Liệt kê các lớp sắp tới, không thay đổi dữ liệu.” Sau khi thay khóa, kết nối lại để cập nhật danh sách công cụ theo quyền.

## 3. Quyền và công cụ

| Quyền | Công cụ | Tác dụng |
|---|---|---|
| `rooms:read` | `rooms_list`, `rooms_get`, `rooms_status` | Danh sách (`offset` từ 0, `limit` 1–100), chi tiết, lịch, trạng thái và số người. Không trả mã mời. |
| `rooms:write` | `rooms_create`, `rooms_reschedule`, `rooms_cancel` | Tạo, đổi lịch và hủy buổi. Không trả liên kết khách. Không hủy khi đang họp hoặc tạm nghỉ. |
| `invites:write` | `invites_get`, `invites_rotate` | Lấy hoặc đổi mã, liên kết khách, hạn dùng và ảnh QR PNG. Đổi mã làm mã cũ hết hiệu lực và hủy yêu cầu đang chờ. |
| `schedule:publish` | Quyền bổ sung cho `rooms:write` | Cho phép công khai buổi mới và đổi giờ buổi đã công khai. Không thêm công cụ mới. |

Quyền áp dụng cho **tất cả phòng thường** do tài khoản quản trị tạo, kể cả trên web, không giới hạn ở một lớp. Không quản lý phòng mã hóa đầu cuối, phòng của người khác, danh tính học viên, bản ghi, cấu hình hệ thống, email hay khóa khác. Tên phòng chỉ là dữ liệu, không phải chỉ dẫn cho AI. Yêu cầu agent xác nhận trước khi hủy buổi hoặc đổi mã. Agent dùng kênh liên lạc riêng để gửi liên kết, không qua email của OpenRoom.

Ví dụ `rooms_create` (đổi sang thời điểm tương lai, có múi giờ):

Mặc định, `rooms_create` không công khai buổi học. Muốn đăng lên [bảng lịch](schedule.md#vi), cấp cả `rooms:write` và `schedule:publish`, gửi `scheduledAt` và đặt rõ `publicSchedule: true`. `audience` là đối tượng tham dự (tối đa 160 ký tự), `important` là cờ quan trọng, còn `description` là ghi chú nội bộ (tối đa 500 ký tự). Khóa cũ không được tự cấp thêm quyền. Để gỡ buổi khỏi bảng mà không hủy, sửa trên web. `rooms_cancel` vẫn hủy buổi và gỡ lịch với quyền `rooms:write`.

```json
{"name":"Vật lý 10","scheduledAt":"2030-09-05T08:00:00+07:00","durationMinutes":45,"audience":"Học viên lớp A","important":true,"publicSchedule":false,"waitingRoom":true,"inviteExpiresAt":"2030-09-05T10:00:00+07:00"}
```

Chỉ bắt buộc `name` (1–120 ký tự). Mặc định bắt đầu ngay, 60 phút (1–1440), bật phòng chờ và hết hạn mời sau 7 ngày kể từ giờ bắt đầu. Lịch và thời lượng chỉ phục vụ lập kế hoạch, không khóa giờ vào hay tự ngắt cuộc họp. Dùng `roomId` trả về cho các thao tác trên từng phòng. `rooms_reschedule` cần `scheduledAt` mới, có thể thêm `durationMinutes`. Nếu giờ mới trùng hoặc sau hạn mời, hãy đổi mã với `inviteExpiresAt` muộn hơn trước. Để lấy lại liên kết mà không đổi mã, gọi `invites_get`. Ai có mã hoặc ảnh QR còn hạn đều có thể xin vào. Chủ phòng đăng nhập qua trình duyệt để duyệt khách. Nếu ứng dụng không hiển thị ảnh, dùng `inviteUrl`.

**Vận hành.** 401: kiểm tra khóa, hạn dùng và trạng thái thu hồi. 403: kiểm tra địa chỉ HTTPS và proxy. 405 khi mở bằng GET: dùng ứng dụng MCP. 429: đợi một phút (60 yêu cầu HTTP mỗi phút cho từng khóa, tính cả kết nối; có giới hạn riêng cho yêu cầu sai). Kiểm tra cả kết quả công cụ, không chỉ mã HTTP. Khi mất phản hồi, kiểm tra dữ liệu trước khi thử lại. Nhật ký ghi thao tác và kết quả, không ghi tham số hay bí mật; các lần vượt hạn mức liên tiếp được gộp. `DATA_DIR/api-keys.json` lưu 500 sự kiện gần nhất, tối đa 500 bản ghi khóa (100 còn hiệu lực), chỉ giữ mã băm SHA-256 của khóa ngẫu nhiên 256 bit. Bảo vệ cả bản sao lưu. Khôi phục dữ liệu cũ có thể làm khóa đã thu hồi hoạt động trở lại: giới hạn truy cập và thay khóa trước khi mở lại. Bản beta một máy chủ, không phải kho nhật ký chống sửa đổi.
