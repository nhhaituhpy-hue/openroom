# Hướng dẫn sử dụng OpenRoom

[English](usage.md) · [Cài trong 5 phút](install.vi.md) · [Giới thiệu dự án](../README.vi.md) · [Khắc phục sự cố](../SUPPORT.md)

Mở các đường dẫn dưới đây **trên máy chủ OpenRoom của bạn**, không phải trang giới thiệu dự án. Chọn **EN / VI** để đổi ngôn ngữ. Nếu bạn vừa bấm liên kết từ trang quản trị, hãy quay lại thẻ cũ để thao tác.

| Bạn muốn làm gì? | Bắt đầu từ đây |
| --- | --- |
| Tham gia lớp học | [Vào phòng với tư cách khách](#join) · [Phát biểu, chia sẻ màn hình](#classroom) |
| Tổ chức buổi họp | [Tạo hoặc tìm phòng](#rooms) · [Mời khách](#invites) · [Duyệt khách, điều phối](#classroom) · [Tạm nghỉ](#breaks) |
| Xếp lịch cả khóa | [Lên lịch riêng hoặc công khai](#schedule) · [Mã hóa đầu cuối (beta)](#e2ee) |
| Lưu bài giảng | [Ghi hình và xử lý cảnh báo](#record) · [Chọn nơi lưu](#drive) · [Phát, tải hoặc xóa](#library) |
| Quản trị máy chủ | [Tài khoản và email](#accounts) · [Báo cáo và thời hạn lưu](#privacy) · [Kết nối qua MCP](#mcp) · [Kết nối từ xa](#network) |
| Dùng công cụ trong phòng | [Phản hồi, hỏi đáp, bình chọn, chương trình, bảng trắng, nhóm, phụ đề](#room-tools) |
| Sau buổi học | [Điểm danh, tài liệu, mẫu phòng, nhắc lịch](#reports) · [Công cụ lịch](#calendar-tools) |
| Vận hành máy chủ | [Công cụ quản trị](#admin-tools) |

<a id="join"></a>
## Vào phòng với tư cách khách

1. Mở liên kết mời riêng, quét mã QR hoặc nhập mã mời tại `/`. Bạn chỉ cần tên hiển thị, **không cần tài khoản**. Nếu chỉ có lịch công khai, hãy xin chủ phòng gửi lời mời. Với phòng mã hóa, bạn cần nhận thêm [khóa giải mã](#e2ee) qua kênh riêng.
2. Chọn **Vào phòng**. Nếu bật phòng chờ, bạn có thể chờ chủ phòng duyệt tối đa năm phút hoặc hủy yêu cầu. Mic và camera vẫn tắt. Nếu lời mời không còn hiệu lực, hãy xin liên kết mới. Liên kết `localhost` chỉ dùng được trên máy chạy OpenRoom. Trước khi vào, nút **Thử thiết bị** (không bắt buộc) phát một âm ngắn để kiểm tra loa và hiển thị mức âm thanh của micro khi bạn bấm **Kiểm tra micro**. Micro chỉ mở khi bạn bấm; âm thanh không phát ra loa và không gửi vào phòng. Bạn cũng có thể xem trước camera; hình chỉ hiển thị trên máy bạn. Nút **Kiểm tra kết nối** chỉ xác nhận máy chủ phản hồi, không đo chất lượng âm thanh hay hình ảnh. Đóng hộp thoại thì mọi thử nghiệm dừng ngay.
3. Ban đầu bạn chỉ nghe, xem và trò chuyện. Nếu trình duyệt chặn âm thanh, hãy làm theo lời nhắc để bật tiếng. Chú ý thông báo ghi hình. Nếu không đồng ý, hãy yêu cầu chủ phòng dừng hoặc rời phòng. Khi kết nối lại, bạn cần lời mời còn hiệu lực và phải được duyệt lại nếu có phòng chờ.

<a id="rooms"></a>
## Tạo, mở lại hoặc xóa phòng

- **Quản trị viên:** tại `/admin`, đặt tên phòng, giữ phòng chờ đang bật rồi chọn **Tạo phòng**. Sao chép liên kết khách hoặc tải ảnh QR, sau đó chọn **Vào với vai trò chủ phòng**. Thử liên kết khách trong cửa sổ ẩn danh.
- **Chủ phòng:** mở **Danh sách phòng** (`/home`). Chọn **Tạo phòng** để mở ngay một phòng không có phòng chờ. Nếu cần duyệt khách, chỉnh [Quyền tham gia](#invites) trước khi gửi lời mời hoặc chọn **Lên lịch** và yêu cầu duyệt. Tìm theo tên hoặc mã mời để mở lại phòng. Chỉ người tạo phòng hoặc quản trị viên mới được vào với vai trò chủ phòng.
- **Rời phòng** chỉ ngắt kết nối của bạn. Khi chủ phòng cuối cùng rời đi, đồng hồ dừng nhưng lời mời còn hạn vẫn dùng được. **Xóa** trên Trang chủ ngắt kết nối của mọi người và vô hiệu hóa lời mời. Không thể hoàn tác. Nếu chỉ muốn [tạm nghỉ](#breaks), đừng xóa phòng. Xóa phòng không xóa tệp ghi hình.

<a id="schedule"></a>
## Lên lịch riêng hoặc công khai

1. Trên `/home`, chọn **Lên lịch**. Quản trị viên cũng có thể mở **Lịch tháng** (`/calendar`) rồi chọn ngày để tạo buổi học. Nhập giờ bắt đầu trong tương lai theo giờ địa phương và thời lượng (1–1.440 phút, mặc định 60). Kiểm tra múi giờ. Phòng tức thời chưa có giờ hẹn không hiện trên lịch.
2. Mỗi buổi mặc định riêng tư. Chủ phòng và người phụ trách được đổi giờ họp riêng thuộc phạm vi của mình trong bộ phận. Chỉ quản trị viên được công khai lịch qua giao diện này. Nếu hai buổi trùng giờ, ghi rõ đối tượng như “Học viên lớp A” và “Phụ huynh”. Có thể đánh dấu quan trọng. Khi chọn **Hiển thị trên lịch công khai**, mọi người, kể cả công cụ tìm kiếm, đều có thể xem tên buổi, đối tượng, mức độ quan trọng, giờ bắt đầu và thời lượng. Không điền tên cá nhân, liên kết hay mã mời vào các ô này. Mô tả là ghi chú nội bộ.
3. Gửi `/schedule` để xem lịch công khai theo tháng hoặc ngày. Chọn ngày trên dải từ Thứ Hai đến Chủ nhật, dùng mũi tên để chuyển tuần hoặc chọn **Hôm nay**. Trạng thái tính theo giờ dự kiến trong múi giờ của người xem, không dựa vào số người trong phòng. Xem lịch không cấp quyền vào phòng. Hết giờ không ngắt cuộc họp. Hãy gửi lời mời riêng.
4. Để gỡ lịch, bỏ chọn công khai rồi lưu. Việc này không hủy phòng và không thu hồi được bản sao người khác đã lưu. Chỉ đổi giờ bắt đầu hoặc thời lượng khi phòng trống, đồng hồ không chạy và phòng không tạm nghỉ. Nếu người khác vừa sửa, hãy tải lại. Đổi giờ **không** gia hạn lời mời. [Chi tiết về lịch](schedule.md#vi)

<a id="invites"></a>
## Gửi, thay hoặc thu hồi lời mời

- **Sao chép mã mời** ở đầu phòng họp hoặc trong bảng phòng của trang quản trị chỉ lấy mã. **Sao chép liên kết** trên Trang chủ lấy cả đường dẫn dành cho khách. Không gửi địa chỉ của chủ phòng. Để mời qua email, dán liên kết vào thư riêng. Khi đã cấu hình gửi thư, người tạo phòng hoặc quản trị viên cũng có thể gửi lời mời qua API `POST /api/rooms/:id/invite`.
- Mở **Mã QR mời vào phòng** trên Trang chủ hoặc trong cuộc họp rồi chọn **Tải ảnh PNG**. Trình duyệt tự tạo QR từ đường dẫn khách. Ai chụp được ảnh cũng có thể dùng lời mời. Hãy in lại sau khi đổi liên kết.
- Trên Trang chủ, mở **Quyền tham gia**. **Thu hồi liên kết** chặn lượt vào mới. Để mở lại hoặc đổi chế độ duyệt, chọn hạn mới trong tương lai, bật **Yêu cầu chủ phòng duyệt khách** nếu cần rồi **Đổi liên kết**. Gửi lại liên kết mới. Theo mặc định, lời mời mới hết hạn sau bảy ngày kể từ lúc tạo hoặc giờ bắt đầu đã hẹn, tính từ mốc muộn hơn. Kiểm tra riêng hạn của các liên kết cũ.
- Hết hạn, thay hoặc thu hồi liên kết sẽ hủy yêu cầu đang chờ nhưng không ngắt người đã vào. Muốn ngắt kết nối của một người, mở [Mọi người](#classroom). [Quy định về lời mời](invites.md#tiếng-việt)

<a id="classroom"></a>
## Điều phối phòng và phát biểu

**Đang chờ duyệt?** Ba chấm báo yêu cầu đang chờ, không phải đếm ngược. Bạn có thể hủy. Chủ phòng thấy biểu tượng chuông và số người chờ. Mở **Mọi người** để duyệt kể cả khi đã đóng thông báo. Quyền phát biểu và chia sẻ màn hình được duyệt riêng, không tự bật thiết bị. Khi bật chế độ giảm chuyển động trên thiết bị, bạn vẫn thấy thông báo và các nút thao tác.

Trong **Mọi người**, bật **Ngưng nhận thêm người vào** để hủy yêu cầu đang chờ và tắt thông báo xin vào mà không ngắt người đang họp. Tắt nút này để nhận khách trở lại. Cả khách vào thẳng lẫn khách mất kết nối đều phải chờ mở lại. Chủ phòng vẫn vào được. Trạng thái này được giữ kể cả khi khởi động lại máy chủ hoặc đổi mã mời, cho đến khi chủ phòng tắt. Khách cần thử lại với mã còn hiệu lực, theo quy định phòng chờ như trước. Yêu cầu phát biểu và chia sẻ màn hình vẫn hoạt động. Nếu lộ liên kết, hãy đổi liên kết trước khi mở lại.

[Tài khoản và bộ phận](departments.vi.md) — Trong trang quản trị, tạo bộ phận và cấp tài khoản riêng cho từng chủ phòng. Người phụ trách có thể quản lý các phòng thông thường trong bộ phận. Không cần máy chủ email.

[Bảo vệ phòng](protection.vi.md) — Giới hạn lượt truy cập giúp giảm yêu cầu vào phòng dồn dập. Chế độ tự động dùng ALTCHA tự host. Có thể chọn Cloudflare Turnstile. Xem thống kê và cấu hình bảo vệ trong trang quản trị, hoặc yêu cầu xác minh mọi khách mới trong Mọi người.

| Việc cần làm | Cách thực hiện |
| --- | --- |
| Duyệt khách | Chủ phòng mở **Mọi người → Phòng chờ** rồi chọn **Cho vào** hoặc **Từ chối**. Tên hiển thị không chứng minh danh tính. Khách được vào chỉ có quyền nghe, xem và trò chuyện. |
| Phát biểu | Khách chọn **Xin phát biểu** hoặc **Hạ tay** để rút yêu cầu. Chủ phòng duyệt trong **Mọi người**. Khách tự bật mic hoặc camera và cấp quyền cho trình duyệt. Duyệt không tự bật thiết bị. |
| Nghe nhiều người nói | Khi phòng chuyển tiếp nhiều micro, mỗi giọng phát riêng và cùng lúc; danh sách loa đổi đầu ra cho tất cả. Nếu nhiều micro cùng bật hơn mức phòng chuyển tiếp, micro vừa tắt rồi bật lại phải có tiếng nói mới thì mới được chuyển tiếp trở lại. |
| Chia sẻ màn hình | Khách đã có quyền phát biểu chọn **Xin chia sẻ màn hình** và có thể hủy yêu cầu trong lúc chờ. Sau khi được duyệt, bấm **Chia sẻ màn hình** rồi chọn cửa sổ hoặc màn hình. Chủ phòng có thể từ chối hoặc dừng chia sẻ. Mỗi lần chia sẻ mới cần xin lại. Quyền này không kiểm soát nội dung camera ảo. |
| Trả lời xong | Chọn **Kết thúc phát biểu** để tắt mic, camera và chia sẻ nhưng vẫn ở lại nghe. Chỉ tắt mic chưa kết thúc lượt. Chủ phòng có thể thu quyền; khách có thể giơ tay lại. |
| Theo dõi bài học | Chuyển giữa lưới và **Tiêu điểm** hoặc ghim một ô. Chủ phòng chọn **Tất cả** để xem khách đã vào theo trang (mặc định tối đa sáu người mỗi trang). Ai chưa bật camera sẽ có ô tên. Chế độ này không bật thiết bị hay xem màn hình máy của khách. |
| Chỉ nghe | Bấm **Chỉ nghe** để ngừng nhận hình camera trên máy bạn khi mạng yếu. Tiếng và màn hình chia sẻ vẫn nhận; người khác và bản ghi không đổi. Bấm lại để nhận hình camera trở lại. Nếu đang xem **Tất cả**, chế độ này đóng trang đó vì không còn camera. |
| Kết nối của tôi | Bấm **Kết nối** để xem độ trễ (RTT) và mất gói âm thanh của đường truyền đang dùng. Mất gói tính theo chênh lệch hai mẫu của cùng một nguồn nhận; đổi người nói hoặc tạo lại kết nối thì bắt đầu lại từ mốc mới. Chưa có mẫu thì hiện **Chưa có dữ liệu**, không hiện 0 ms hay 0 %. Số đo tại máy bạn, không gửi lên máy chủ. Nếu mất gói kéo dài ở ba mẫu liên tiếp (từ 5%), ứng dụng hiện cảnh báo kèm nút **Bật Chỉ nghe**; cảnh báo tắt sau ba mẫu tốt (tối đa 2%). Ứng dụng không tự đổi chế độ. |
| Trò chuyện hoặc mời khách ra | Tin nhắn không được lưu làm lịch sử; người vào sau không thấy tin trước đó. Trong **Mọi người**, kiểm tra tên rồi xác nhận **Mời rời phòng**. Đây không phải lệnh cấm: khách vẫn có thể xin vào lại nếu lời mời còn hiệu lực. |

Một vệt sáng mảnh mở ra khi bật camera và thu lại khi tắt. Viền quanh ô hình giúp nhận ra người đang nói. Nếu mất kết nối, hãy xem thông báo trạng thái để biết khi nào đã vào lại phòng. Hiệu ứng chỉ hiển thị trên thiết bị của người xem, không cần cài thêm.

<a id="breaks"></a>
## Nghỉ trưa hoặc nghỉ qua đêm

Dừng ghi và đợi lưu xong. Chủ phòng chọn **Tạm nghỉ**, hẹn giờ trở lại hoặc chọn **Chưa hẹn giờ**, có thể thêm lời nhắn một dòng tối đa 240 ký tự. Chỉ người đã vào phòng mới thấy lời nhắn trong giờ nghỉ. Mọi người có thể ở lại trò chuyện hoặc vào lại bằng liên kết còn hạn. Phòng dừng truyền âm thanh, hình ảnh, dừng ghi và dừng tính giờ.

Giờ trở lại hiển thị theo múi giờ từng người. Đến giờ hẹn, chủ phòng đã đăng nhập phải chọn **Tiếp tục họp**. Thiết bị vẫn tắt. Duyệt lại quyền nếu cần và chủ động ghi lại sau khi được đồng ý. Mất kết nối ngắn có thể không tách buổi nhưng thời gian gián đoạn không được tính. [Phòng mở lâu và bản ghi](long-sessions.md#phòng-mở-lâu-và-bản-ghi)

<a id="record"></a>
## Ghi bài giảng và xử lý cảnh báo

Trong phòng thường, xin phép mọi người về việc ghi âm, ghi hình và ghi màn hình chia sẻ. Chủ phòng bấm **Ghi hình** và xác nhận. Người vào sau cũng thấy thông báo; hãy dừng để hỏi ý kiến họ. Thông báo không thu thập sự đồng ý của từng người và không phát hiện công cụ ghi bên ngoài.

Mỗi trình duyệt ghi độc lập, kết hợp hình và tiếng nhận được với mic của mình, không ghi riêng từng người. Dùng trình duyệt hỗ trợ MediaRecorder với WebM. Các phần được đánh số, mỗi phần khoảng hai phút hoặc 12 MiB, tùy mốc nào đến trước. **Dừng** và chờ xác nhận lưu trước khi rời phòng, đăng xuất hoặc đóng thẻ.

Trong lúc lưu, danh sách phần hiện từng phần và trạng thái: **Đang gửi**, **Đã lưu trên máy chủ**, **Chưa rõ kết quả** hoặc **Máy chủ từ chối**. Thiếu phản hồi không bao giờ bị hiện là đã lưu hay chắc chắn mất, và danh sách chỉ nói về bản trên máy chủ — trạng thái xuất Drive xem riêng trong thư viện. Phần chưa rõ hoặc bị từ chối vẫn giữ liên kết tải về trong thẻ. Chủ phòng có thể chọn **Giữ phần chưa gửi trên máy này** trong bảng phần ghi: phần chưa xác nhận được lưu trong trình duyệt này 7 ngày, tối đa 500 MB, phần cũ nhất bị xóa trước, và chỉ tài khoản đang đăng nhập đã ghi phần đó mới thấy, gửi lại hay xóa được. Mặc định tắt và không tự gửi cho đến khi bạn chọn **Gửi lại**.

Phần chưa có phản hồi hoặc bị từ chối vẫn giữ bản trong thẻ và hiện nút **Gửi lại**. Bấm để gửi lại đúng phần đó, kể cả khi máy chủ đã lưu — khi đó máy chủ trả về phần đã lưu chứ không tạo bản trùng. Không có lần gửi lại tự động, liên kết tải về vẫn còn cho đến khi phần được xác nhận; nếu đã hết quyền, máy chủ từ chối.

Nếu một phần được gửi lại, máy chủ đối chiếu theo người ghi, phòng, phiên và số phần: cùng nội dung thì trả về phần đã lưu, không tạo bản thứ hai; khác nội dung thì báo xung đột và không ghi đè.

| Cảnh báo | Cách xử lý |
| --- | --- |
| Còn năm phút trong giới hạn hai giờ | Chọn **Ghi thêm 2 giờ** để tính lại từ lúc bấm, kể cả khi tự ghi bài một mình. Nếu không, chỉ bản ghi dừng, cuộc họp vẫn tiếp tục. |
| Khách cuối cùng rời đi trong lúc ghi | Khách trở lại sẽ hủy đếm ngược mười phút. **Ghi tiếp 10 phút** bắt đầu lại mười phút. Chủ phòng khác và người đang chờ không tính là khách. Nếu từ đầu chỉ có chủ phòng thì không có mốc này. |
| Sắp hết phiên đăng nhập | Cảnh báo khi còn khoảng 6 phút 30 giây. Dừng ghi sớm khoảng 90 giây để lưu. Chờ lưu xong, đăng nhập lại rồi mở lại phòng. Chỉ bắt đầu ghi khi còn hơn hai phút đăng nhập. |

Mốc nào đến trước thì dừng theo mốc đó. Gia hạn ghi không gia hạn đăng nhập. Tạm nghỉ, rời phòng hoặc mất kết nối đều dừng ghi; phải tự bấm ghi lại. Máy ngủ hoặc trình duyệt bị đóng đột ngột có thể làm mất phần cuối. Nếu chưa xác nhận được việc tải lên, hãy tải bản cục bộ được đề nghị **trước khi đóng thẻ** rồi kiểm tra thư viện. Máy chủ đã nhận không có nghĩa là Drive đã lưu.

<a id="drive"></a>
## Chọn nơi lưu cho phần ghi mới

**Quản trị → Google Drive** là tùy chọn. Khi xuất bản ghi, bản sao được gửi đến Google theo điều khoản của Google. Kiểm tra quyền chia sẻ kế thừa và dung lượng trống trước khi ghi.

- **OAuth:** bật Drive API, tạo ứng dụng web và đăng ký đúng URI chuyển hướng đã sao chép từ trang quản trị. Lưu Client ID và Client Secret, chọn **Kết nối Google Drive** rồi cấp quyền. Mở hoặc đổi thư mục: dùng thư mục mặc định do ứng dụng quản lý, chọn thư mục có quyền ghi theo ID hoặc tạo thư mục mới. Dán liên kết không tự cấp quyền. Phần mới nằm trong `thư mục đã chọn / YYYY-MM-DD / tên phòng` theo ngày bắt đầu từng phần trên máy ghi. Đổi thư mục không di chuyển tệp cũ.
- **Tài khoản dịch vụ:** cấp quyền ghi vào thư mục trên bộ nhớ dùng chung, lưu nội dung JSON của tài khoản và ID thư mục. Tệp vào thẳng thư mục đó. Lưu cấu hình chưa chứng minh gửi thành công; kiểm tra một phần ghi thực tế tại đích. [Cấu hình và sao lưu](recording.md#tiếng-việt--lưu-bản-ghi-lên-google-drive)

Chọn **Chỉ máy chủ**, **Máy chủ và Google Drive**, **Chỉ Google Drive** hoặc **Google Drive và lưu tạm trên máy chủ** (1, 3, 7, 15 hoặc 30 ngày từ lần xác minh đầu tiên). Dù chỉ lưu trên Drive, máy chủ vẫn nhận tệp trước. Muốn tự dọn phải xác nhận; hệ thống chỉ dọn sau khi xác minh đúng bản sao và quyền truy cập. Nếu lỗi, tệp trên máy chủ vẫn còn. Chính sách mới không đặt lịch xóa phần cũ. **Drive có thể là nơi duy nhất còn video.** Sao lưu riêng trước khi đổi quyền hoặc ngắt kết nối.

<a id="library"></a>
## Phát, tải hoặc giải phóng dung lượng

Chỉ quản trị viên xem được **Quản trị → Bản ghi**. Tìm theo tên phòng hoặc tệp, lọc theo ngày địa phương hoặc trạng thái lưu trữ. Kiểm tra dung lượng đang dùng và đã tiết kiệm. Mỗi lần bấm ghi tạo một nhóm mới; phần cũ chưa có mã phiên hiện riêng.

1. **Phát liên tục** tải lần lượt từng phần, ưu tiên máy chủ nếu còn tệp, nếu không thì dùng Drive. Không ghép thành một video. Nếu lỗi, thử lại phần đó hoặc chuyển sang phần sau khi thiếu tệp.
2. Chọn **Tải từ máy chủ** hoặc **Tải từ Drive** nếu còn bản tương ứng. **Mở trên Drive** cần quyền của tài khoản Google đang xem. Khi gửi lỗi, kiểm tra quyền và dung lượng, chọn **Gửi lại lên Drive** nếu có rồi làm mới. Đổi đích có thể chặn lần thử lại; hệ thống không tự chuyển sang tài khoản khác.
3. **Xóa bản trên máy chủ** kiểm tra lại tệp trên Drive và giữ cả mục trong thư viện lẫn bản tóm tắt AI đã lưu. **Gỡ khỏi thư viện** khiến bạn không thể truy cập phần chỉ còn trên Drive qua OpenRoom; hãy lưu liên kết Drive trước. **Xóa vĩnh viễn** xóa bản duy nhất được biết của phần đó và mục tương ứng trong thư viện. Các thao tác này không xóa tệp trên Drive.

   Chọn **Gỡ khỏi thư viện** hoặc **Xóa vĩnh viễn** dù chỉ với một phần cũng sẽ xóa vĩnh viễn bản tóm tắt AI đã lưu của **toàn bộ phiên ghi**. Hãy sao chép bản tóm tắt hoặc tải tệp Markdown trước khi xác nhận.

<a id="accounts"></a>
## Tài khoản quản trị và email tùy chọn

- Đăng nhập `/admin` bằng email và mật khẩu quản trị. Khi [nâng cấp](auth.md#nang-cap) tài khoản chưa có mật khẩu, dùng OTP hoặc OIDC hiện có rồi thêm mật khẩu. Không thiết lập lại. Thử đăng nhập riêng trước khi tắt gửi thư. Lưu xong công việc rồi đăng xuất khỏi trình duyệt này hoặc mọi thiết bị.
- **Gửi email → Thiết lập email:** chọn SMTP có TLS hoặc Resend, nhập địa chỉ gửi đã xác minh và thông tin xác thực rồi **Gửi thử và lưu**. Thư thử chỉ gửi đến quản trị viên. Dịch vụ chấp nhận chưa chắc thư đã tới; kiểm tra hộp thư đến và thư rác. Có thể gửi thử lại, đổi dịch vụ hoặc tắt gửi email. Khi tắt, mã đăng nhập và thư mời không được gửi nữa, mật khẩu vẫn dùng được.
- Nếu chưa cấp tài khoản riêng, để trống danh sách tên miền để chỉ quản trị viên được tạo phòng. `example.org` bao gồm tên miền con; `*` cho phép mọi tên miền. Chủ phòng khác vào `/?tab=host`, dùng mã email hoặc đăng nhập qua tổ chức nếu đã cấu hình (OIDC còn kiểm tra nhóm). Khách không cần đăng nhập. [Phân quyền và đăng nhập](auth.md)

<a id="privacy"></a>
## Xem báo cáo và đặt thời hạn lưu

Trang quản trị hiển thị phòng đang họp, người trực tuyến, thống kê và lịch sử. Kết nối lại được tính thêm lượt vào. Thời gian hoạt động không tính lúc nghỉ hoặc không có chủ phòng. Báo cáo không xác minh danh tính để điểm danh. Nhật ký xem và tải qua OpenRoom chỉ chứng minh có yêu cầu, không chứng minh tải xong. Truy cập thẳng Drive là việc riêng.

Trong **Quyền riêng tư và lưu trữ**, `0` tắt tự động xóa; chọn 1–3.650 ngày để áp dụng ngay cho dữ liệu tham dự và nhật ký yêu cầu theo tuổi dữ liệu, cho số liệu tổng sau khi phòng đóng hoặc ngừng hoạt động. **Xóa lịch sử** xóa báo cáo, dữ liệu tham dự, thống kê và nhật ký yêu cầu, không xóa phòng, lời mời, đồng hồ hay tệp ghi hình. Quản lý riêng tệp, nhật ký máy chủ, bản sao lưu và bản sao bên ngoài. Bảo vệ `data/`, giữ đúng khóa email và Drive, mã hóa riêng bản sao lưu. [Mẫu chính sách riêng tư](privacy-policy-template.md)

<a id="mcp"></a>
## Kết nối công cụ qua MCP (tùy chọn)

Trong **Cài đặt → Khóa API**, tạo khóa có thời hạn riêng cho từng công cụ. Khóa chỉ hiện một lần; lưu trong trình quản lý bí mật, không gửi vào hội thoại. Kết nối `/mcp` bằng Streamable HTTP, gửi tiêu đề Bearer trong mỗi yêu cầu. Bắt đầu với `rooms:read`. `rooms:write` cho phép xếp lịch hoặc hủy; chỉ `invites:write` cho phép lấy hoặc thay lời mời. Công khai buổi mới cần cả `rooms:write` và `schedule:publish`, có `scheduledAt` và đặt rõ `publicSchedule: true`.

Tám công cụ áp dụng cho tất cả phòng thường do quản trị viên làm chủ, không truy cập phòng của chủ khác, phòng mã hóa, danh tính người dự, bản ghi hay cài đặt. Xem hoạt động và lần dùng gần nhất, đổi khóa rồi cập nhật ứng dụng hoặc thu hồi khóa. Nếu lộ lời mời, hãy thay riêng liên kết đó. [Kết nối và phân quyền](mcp.vi.md)

<a id="e2ee"></a>
## Bảo vệ nội dung khi lên lịch (beta)

Mặc định, WebRTC chỉ mã hóa đường truyền đến máy chủ SFU. Khi mọi người đều dùng **Chromium máy tính** phiên bản mới đáng tin cậy qua HTTPS, có thể bật mã hóa đầu cuối khi lên lịch. Lưu khóa và gửi riêng qua kênh đã xác thực, không kèm lời mời hay gửi trong chat. Khi vào phòng, mỗi người nhập khóa rồi đối chiếu riêng cả bốn nhóm mã E2EE trước khi bật thiết bị. Nếu khác mã, hãy rời phòng. Mất khóa hoặc đổi thành viên thì tạo phòng mới với khóa mới.

Chỉ bảo vệ nội dung mic, camera và màn hình, không bảo vệ chat hay siêu dữ liệu. Không có bảo mật chuyển tiếp. Việc kiểm tra sai khóa và chặn ghi hình chỉ diễn ra ở phía trình duyệt. Ứng dụng tiêu chuẩn tắt ghi hình, tải bản ghi lên và xuất Drive nhưng không thể ngăn công cụ ghi bên ngoài. [Giới hạn bảo vệ](e2ee.md#vi)

<a id="network"></a>
## Mời người dùng thiết bị khác

Cấu hình [HTTPS và cổng truyền âm thanh, hình ảnh](deployment.md#trien-khai) rồi sao chép lời mời từ địa chỉ đó. Thử tiếng và hình từ mạng khác. Mặc định không cấu hình STUN/TURN; cân nhắc [TURN tự quản](turn.vi.md) cho mạng hạn chế. Đây là bản beta chạy trên một máy chủ. Giới hạn số người được vào không phải sức tải đã đo; hãy [kiểm thử máy chủ](capacity-planning.md) trước khi mở lớp đông người.

## Tóm tắt bằng OpenAI API (tùy chọn)

Không cần OpenAI để sử dụng OpenRoom. Nếu có sự đồng ý xử lý âm thanh qua dịch vụ bên ngoài, quản trị viên có thể nhập khóa riêng tại `/admin`, chọn giới hạn thời lượng, rồi mở **Thư viện bản ghi** để tóm tắt từng phiên học hoặc họp. Mặc định tắt, có phí API. [Cài đặt, sử dụng và xóa bản tóm tắt](ai-summary.vi.md).

Khi mic đang bật và trình duyệt báo có nhiều hơn một đầu vào, một hộp chọn hiện cạnh nút mic. Chọn đầu vào khác sẽ phát ngay nguồn mới và dừng nguồn cũ; mic bị rút hoặc bị thu hồi quyền sẽ được đóng lại thay vì tiếp tục phát.

Bảng **Xử lý âm thanh** xuất hiện khi trình duyệt hỗ trợ các ràng buộc âm thanh (khử vọng, lọc ồn, tự động tăng âm). Mỗi dòng chỉ hiện khi `getSupportedConstraints()` báo có; tích vào sẽ phát lại mic đang bật và không bị tắt với ràng buộc mới, và không có gì trong đó tự bật mic.

<a id="room-tools"></a>
## Công cụ trong phòng

Chọn **Công cụ** ở thanh dưới để gửi cảm xúc, hỏi đáp, bình chọn, dùng bảng trắng, xem chương trình, liên kết đã ghim và chọn thiết bị. Mở **Mọi người → Nhóm thảo luận** để chia nhóm. Các nút dưới đây là tùy chọn; không có gì tự bật.

| Công cụ | Cách hoạt động |
| --- | --- |
| Phản hồi nhanh | Chọn một biểu tượng trong **Công cụ → Cảm xúc**. Mỗi kết nối gửi một phản hồi trong khoảng 1,5 giây, phát cho cả phòng và không lưu lại; không đụng tới hàng đợi giơ tay. |
| Hỏi đáp và ủng hộ | Người đã vào phòng được gửi câu hỏi; danh sách nằm trong bộ nhớ của phòng nên người còn chờ không thấy, người vào muộn chỉ thấy phần đang có. Chủ phòng đánh dấu đã trả lời; khách ủng hộ một lần mỗi kết nối. Câu bị từ chối vẫn giữ chữ đã gõ. |
| Bình chọn nhanh | Chủ phòng mở một câu hỏi với vài lựa chọn, mọi người bỏ phiếu một lần và có thể đổi, chủ phòng đóng lại. Sau khi đóng không nhận phiếu nữa; bảng tổng hợp không cho biết ai chọn gì. |
| Trợ lý của chủ phòng | Chủ phòng có thể phong một khách đã vào làm trợ lý: duyệt người vào và điều phối phát biểu, nhưng vẫn là khách — không cài đặt, không bình chọn, không ghi hình, không mời. Rời phòng là hết quyền. |
| Chương trình buổi | Chủ phòng giữ danh sách mục (tên, người trình bày, số phút). Mục đang diễn ra được suy ra từ đồng hồ; chương trình không điều khiển đồng hồ thực của phòng. |
| Bảng trắng | Chủ phòng vẽ bằng con trỏ, chèn ảnh JPEG và xoá bảng; người đã vào đều xem được. Người vào muộn nhận bảng hiện tại, phòng khác không thấy. **Xuất PDF** lưu bảng đang xem, không gọi dịch vụ ngoài. |
| Con trỏ và ghi chú khi trình chiếu | Khi đang chia sẻ màn hình, người trình chiếu chỉ được một vị trí và vẽ/xoá nét trên một lớp phủ. Nguồn màn hình không bị sửa; lớp phủ mất khi dừng chia sẻ hoặc đổi nguồn. |
| Nhóm thảo luận | Chủ phòng chia khách thành nhóm (thủ công hoặc chia đều ngẫu nhiên), mỗi nhóm là một phòng media riêng với chat riêng. Trong nhóm không chia sẻ màn hình được; hẹn giờ báo trước khi hết và đưa mọi người trở về. Sau khi chuyển nhóm, mic và camera tắt. |
| Phụ đề trực tiếp | Mặc định tắt. Người nói tự bật phụ đề cho mình và thấy nội dung được gửi; máy chủ giữ sự đồng ý theo từng người, từng phiên và dừng yêu cầu khi họ dừng hoặc rời đi. Bản dịch tiếng Anh là tùy chọn, luôn giữ dòng gốc. |
| Chọn thiết bị và xử lý âm thanh | Hộp chọn mic, camera và (nếu trình duyệt hỗ trợ) loa chỉ hiện khi có hơn một thiết bị. Bảng xử lý âm thanh chỉ hiện thứ trình duyệt thực sự hỗ trợ; không tự bật gì. |

<a id="reports"></a>
## Điểm danh, tài liệu và mẫu phòng

| Việc | Cách hoạt động |
| --- | --- |
| Báo cáo điểm danh | **Quản trị → Điểm danh** ở mỗi dòng phòng liệt kê từng người theo tài khoản hoặc kết nối, kèm mức xác minh, thời lượng có mặt (phút:giây, không làm tròn lên), số kết nối và còn trong phòng hay không. Hai khách trùng tên vẫn là hai dòng; thời gian tạm nghỉ không tính. **Tải .xlsx** xuất đúng các dòng đó. |
| Tài liệu riêng tư | **Quản trị → Tài liệu** tải lên PDF, PNG, JPEG hoặc văn bản (5 MB mỗi tệp, 10 tệp mỗi phòng), liệt kê, tải xuống dạng tệp đính kèm và tạo liên kết có hạn (1, 7, 30 hoặc 90 ngày). Liên kết chỉ hiện một lần khi tạo và thu hồi được; liên kết hết hạn hoặc bị thu hồi thì ngừng hoạt động. Mã mời của phòng không bao giờ là quyền tài liệu. |
| Mẫu phòng | **Lưu thành mẫu** ở mỗi dòng phòng chỉ giữ cấu hình thường (phòng chờ, thời lượng dự kiến, đối tượng, mô tả, mức quan trọng). **Dùng mẫu** tạo phòng riêng tư mới với mã mời riêng; **Xoá** bỏ mẫu và không đụng các phòng đã tạo. |
| Nhắc lịch qua email | Phòng đã hẹn giờ có nút **Nhắc lịch**: bật và chọn nhắc trước 5 phút đến 24 giờ. Thư chỉ gửi tới hộp thư của chủ phòng, cần cấu hình gửi thư, mỗi giờ bắt đầu gửi tối đa một lần và không gửi sau khi huỷ hoặc đổi giờ. |

<a id="calendar-tools"></a>
## Công cụ lịch

| Việc | Cách hoạt động |
| --- | --- |
| Thêm vào lịch | Mỗi dòng lịch có **Thêm vào lịch (.ics)**: giờ UTC, tên phòng và thời lượng dự kiến — không có mã mời hay liên kết khách. |
| Chỉ buổi này | Ở dòng thuộc một chuỗi, **Chỉ buổi này** đổi giờ riêng ngày đó hoặc huỷ riêng ngày đó. Các ngày khác giữ nguyên; phòng đang chạy hoặc tạm nghỉ bị từ chối. |

<a id="admin-tools"></a>
## Công cụ quản trị

| Công cụ | Hiện gì và không bao giờ làm gì |
| --- | --- |
| Dung lượng bản ghi | Dung lượng trống/tổng, kích thước bản ghi và trạng thái sắp đầy. Không tự xoá; không đo được thì ghi là chưa đo, không báo an toàn. |
| Tải máy chủ | CPU, RAM của máy và từng worker (phòng, người, CPU) kèm phạm vi đo. Mẫu cũ hoặc thiếu ghi là không rõ; không hiện tên máy, địa chỉ hay đường dẫn. |
| Thống kê sử dụng | Tắt cho tới khi quản trị viên duyệt chính sách. Sau đó là tổng hợp ngày/tháng theo bộ phận (lượt vào, byte, mẫu vòng tay) kèm đơn vị và độ phủ; lượt vào không phải số người duy nhất; tắt chính sách thì xoá dữ liệu đã thu. |
| Sao lưu và khôi phục cấu hình | Gói JSON kèm danh mục những gì có và không có trong gói. Bí mật và dữ liệu cá nhân ghi rõ là bị loại và không khôi phục được từ gói. Khôi phục xem trước trước, từ chối gói sai/lạ mà không đổi gì, giữ cấu hình cũ để hoàn tác một bước, và bỏ qua phần chứa bí mật để cấu hình tay. |
| Tên, logo và màu nhấn | Tên đơn vị, logo PNG/JPEG/WebP (256 KB, từ chối SVG) và một màu nhấn để suy ra cả bảng màu. Màu không giữ được tương phản bị từ chối, không tự chỉnh; đặt lại đưa mọi thứ về mặc định. |
| Cài như ứng dụng | Trình duyệt hỗ trợ có thể cài OpenRoom từ trang chủ. Ngoại tuyến chỉ giữ vỏ ứng dụng — trang chờ nói rõ cần kết nối mới họp được. Liên kết mời và phản hồi API không bao giờ bị lưu đệm hay phát lại. |
| Webhook cho n8n | Một sự kiện, `meeting.ended`, gửi tới địa chỉ quản trị viên đặt (https, hoặc http chỉ với địa chỉ nội bộ/loopback) và gửi thử được. Nội dung chỉ có mã, mốc thời gian và số đếm — không tên, email, mã mời, tên phòng hay bí mật. Mỗi lần gửi có mã sự kiện để loại trùng; tắt được. |
