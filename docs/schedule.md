# Class and meeting schedules

[Tiếng Việt](#vi) · [MCP](mcp.md) · [Invitations](invites.md)

1. Sign in at `/admin` and open the monthly calendar (`/calendar`). Move between months or return to today. Select a date to see that day's scheduled sessions. Unscheduled instant rooms do not appear. The day URL refers to a local calendar date, not a UTC instant. Both day views show Monday through Sunday. Select a date in the strip or use the previous/next week arrows to keep the same weekday.
2. Schedule a class or edit one. Enter a start time and duration (1–1,440 minutes; 60 by default). For simultaneous meetings, use a group label such as **Class A** or **Parents** and mark priority sessions as important. Internal notes are separate from the audience label.
3. **Private by default.** Only publish with permission. A listed session exposes the title, audience, important flag, start and duration to anyone, including search engines. Use group names, never individual names, emails, links, codes or keys. Review old titles before listing. Uncheck public visibility and save to remove the listing without cancelling the room. This cannot recall copies already made by viewers.
4. Share `/schedule` for the public day and month views. Times follow the viewer's browser time zone. Status follows the planned interval: upcoming before the start, live from the start until just before the end, then ended. It does **not** report actual attendance, open a room or disconnect people. The board refreshes periodically. Send the guest link or QR separately; waiting room, invite expiration and revocation are independent of listing.

No migration or re-enrollment is required. Old sessions have no public flag and remain private. Back up all of `data/` and any separate keys before upgrades. For publication through an agent see [MCP permissions](mcp.md). A key with `schedule:publish` requires this server revision or newer; do not run an older key reader against newer key records.

<a id="vi"></a>

## Lịch học và họp

1. Đăng nhập `/admin`, chọn **Lịch tháng** (`/calendar`). Chuyển tháng, về hôm nay hoặc chọn ngày để xem chi tiết. Phòng tạo tức thời chưa có lịch sẽ không xuất hiện. Ngày trong đường dẫn là ngày theo giờ địa phương của người xem. Cả hai lịch ngày đều hiện đủ Thứ Hai đến Chủ nhật. Chọn ngày trong tuần hoặc dùng mũi tên để chuyển tuần mà giữ nguyên thứ đang xem.
2. Tạo hoặc sửa lịch, chọn giờ bắt đầu và thời lượng từ 1 đến 1.440 phút (mặc định 60 phút). Với các buổi trùng giờ, ghi rõ đối tượng như **Học viên lớp A** hoặc **Phụ huynh**. Đánh dấu quan trọng nếu cần. Ghi chú nội bộ tách biệt với đối tượng tham dự.
3. **Mặc định riêng tư.** Chỉ công khai khi có sự đồng ý. Bất kỳ ai, kể cả công cụ tìm kiếm, đều có thể xem tên buổi, đối tượng, nhãn quan trọng, giờ bắt đầu và thời lượng. Chỉ dùng tên nhóm, không nhập tên cá nhân, email, liên kết, mã mời hay khóa. Kiểm tra tên buổi cũ trước khi đăng. Bỏ chọn công khai và lưu để gỡ lịch mà không cần hủy buổi. Không thể thu hồi bản sao mà người xem đã lưu.
4. Chia sẻ `/schedule` để xem lịch ngày hoặc tháng. Giờ hiển thị theo múi giờ trình duyệt. Trước giờ bắt đầu là **Sắp tới**, từ giờ bắt đầu là **Đang diễn ra**, đến đúng giờ kết thúc là **Đã kết thúc**. Đây là trạng thái theo lịch, không cho biết có ai trong phòng, không mở phòng hay tự ngắt cuộc họp. Bảng tự cập nhật định kỳ. Gửi liên kết hoặc QR riêng cho khách; chế độ phòng chờ, thời hạn và thu hồi lời mời không phụ thuộc vào việc công khai lịch.

Không cần tạo lại tài khoản hay khóa. Buổi cũ chưa có cờ công khai vẫn riêng tư. Trước khi nâng cấp, sao lưu toàn bộ `data/` và các khóa lưu riêng. Xem [quyền MCP](mcp.vi.md) để công khai qua AI Agent. Khi đã tạo khóa có `schedule:publish`, không dùng phiên bản cũ để đọc tệp khóa mới.
