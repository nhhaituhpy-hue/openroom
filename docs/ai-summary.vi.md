# OpenAI API: tóm tắt buổi học và cuộc họp

[English](ai-summary.md) · [Cài đặt](install.vi.md) · [Ghi hình](recording.md) · [Ví dụ](https://nhhaituhpy-hue.github.io/openroom/?lang=vi#ai-summaries)

Quản trị viên có thể tạo bản nháp riêng tư cho **một phiên ghi đã lưu**. Đây không phải bản chép nguyên văn hay biên bản chính thức. Tính năng mặc định tắt. Họp, ghi hình, xem lại và lên lịch qua MCP không cần tài khoản OpenAI. Khóa cấp cho AI Agent trong OpenRoom **không phải** khóa OpenAI.

## Bật tính năng trên máy chủ tự quản

1. Cài đặt hoặc cập nhật cả máy chủ và giao diện. Ảnh Docker của máy chủ có sẵn **FFmpeg**. Nếu chạy Node trực tiếp, cài FFmpeg còn được hỗ trợ, có WebM/Opus và PCM. Kiểm tra `ffmpeg -version` bằng tài khoản chạy dịch vụ. Cho phép máy chủ kết nối HTTPS ra `api.openai.com` khi dùng tính năng này. Không cần mở thêm cổng vào.
2. Tạo [khóa dự án OpenAI](https://platform.openai.com/api-keys) riêng, có quyền chép lời và tạo phản hồi. Xem [bảng giá API](https://openai.com/api/pricing/) và đặt cảnh báo chi tiêu. Chép lời và tóm tắt tính phí riêng. Giới hạn số phút mỗi phiên **không phải** trần chi phí.
3. Đăng nhập `/admin` qua HTTPS (hoặc máy cục bộ khi thử). Mở phần OpenAI, nhập khóa, chọn ngôn ngữ đầu ra, mô hình và giới hạn phút, bật tính năng rồi lưu. Không cần SSH hoặc khai báo biến môi trường. Khóa đã lưu không hiện lại. Nút lưu chỉ kiểm tra định dạng, không gọi OpenAI, không xác nhận số dư hoặc quyền dùng mô hình.
4. Mô hình chép lời là `gpt-transcribe`. Chọn `gpt-5.4-mini` (mặc định) hoặc `gpt-5.5` để tóm tắt. Giới hạn mặc định 120 phút, cho phép 1–480 phút. Mỗi lần xử lý tối đa 480 phần, mỗi phần tối đa 10 phút âm thanh sau giải mã. Bản ghi thông thường chia phần ngắn hơn nhiều. Khả năng sử dụng mô hình tùy tài khoản.

## Tạo và kiểm tra bản nháp

1. Xin phép cả việc **ghi hình và gửi âm thanh cho dịch vụ AI bên ngoài**. Với lớp học, kiểm tra yêu cầu của nhà trường, phụ huynh hoặc người giám hộ. Chưa có đủ sự đồng ý thì không gửi. Ô xác nhận là cam kết của quản trị viên, không tự thu thập ý kiến từng người.
2. Dừng ghi, đợi tải lên hoàn tất rồi mở **Thư viện bản ghi**. Kiểm tra có đủ phần, phát thử âm thanh và chọn tóm tắt đúng phiên. Ghi lại sau giờ nghỉ tạo phiên mới dù dùng cùng phòng. Tệp cũ không có thông tin nhóm được tính riêng. Hệ thống có thể không phát hiện được phần cuối chưa từng tải lên. Phòng bật mã hóa đầu cuối không dùng được trình ghi tích hợp.
3. Chọn **Buổi học** để lấy kiến thức, ví dụ và bài tập, hoặc **Cuộc họp** để lấy ý kiến, quyết định, người phụ trách và thời hạn. Chọn tiếng Việt hoặc tiếng Anh, kiểm tra phạm vi và chi phí, xác nhận quyền xử lý rồi bắt đầu. Mỗi máy chủ xử lý một yêu cầu tại một thời điểm. Có thể đóng hộp thoại rồi mở lại để xem tiến độ. Duy trì phiên đăng nhập quản trị. Hủy không thu hồi dữ liệu đã gửi và không hoàn lại phí đã phát sinh.
4. Đối chiếu với bản ghi, nhất là tên, số liệu, bài tập và ngày hạn. Âm thanh đã trộn chung nên không thể đảm bảo nhận diện người nói. Phần không thu được tiếng, nội dung chat, chữ trên màn hình và khoảng thời gian ngoài bản ghi không được phân tích. AI có thể sai. Sau khi kiểm tra, có thể sao chép hoặc tải bản Markdown. Tạo lại hoặc thử lại có thể phát sinh toàn bộ chi phí lần nữa.
5. Xóa riêng bản tóm tắt nếu vẫn muốn giữ bản ghi. Tắt AI hoặc gỡ khóa không xóa bản nháp cũ. Xóa bản nháp không xóa tệp đã tải về, bản sao lưu hay dữ liệu do nhà cung cấp lưu giữ.

Chọn **Gỡ khỏi thư viện** hoặc **Xóa vĩnh viễn** dù chỉ với một phần cũng sẽ xóa vĩnh viễn bản tóm tắt AI đã lưu của **toàn bộ phiên ghi**. Hãy sao chép bản tóm tắt hoặc tải tệp Markdown trước khi xác nhận. **Xóa bản trên máy chủ** vẫn giữ bản tóm tắt vì hệ thống kiểm tra bản trên Drive và giữ mục trong thư viện. Khi thêm phần mới, bản tóm tắt cũ cũng mất hiệu lực.

## Dữ liệu đi đâu?

Máy chủ đọc từng phần theo thứ tự, ưu tiên tệp cục bộ, nếu không còn thì dùng bản Google Drive đã xác minh và còn quyền truy cập. FFmpeg tách âm thanh đơn kênh. OpenRoom gửi âm thanh cho [Audio Transcriptions](https://developers.openai.com/api/docs/guides/speech-to-text), sau đó gửi văn bản cho [Responses API](https://developers.openai.com/api/docs/guides/text) với `store: false`. Phiên dài có thể cần nhiều lượt tóm tắt trung gian. Không gửi video, chat, liên kết Drive, danh sách người dự hoặc thông tin mời cho OpenAI. Lời nói vẫn có thể chứa dữ liệu cá nhân. `store: false` không phải cam kết không lưu dữ liệu dưới mọi hình thức. Xem [chính sách dữ liệu của OpenAI](https://developers.openai.com/api/docs/guides/your-data).

OpenRoom không lưu bản chép lời thô hoặc tệp âm thanh trung gian. Bản nháp cuối và trạng thái công việc nằm trong `DATA_DIR/summaries/`, không đưa lên lịch công khai hay cấp cho MCP. Hãy xóa khi không cần nữa. Xóa lịch sử điểm danh không xóa bản ghi hay bản tóm tắt. Bảo vệ cả bản sao lưu, nhất là `ai-settings.vault` và `ai-settings.key` trong `DATA_DIR`. Người có đủ hai tệp và dữ liệu cài đặt có thể khôi phục khóa. Nếu bị lộ, thu hồi tại OpenAI. Gỡ khóa khỏi OpenRoom không thu hồi khóa ở nhà cung cấp.

## Khắc phục và kiểm chứng

- **Không có tiếng hoặc không đọc được tệp:** phát thử từng phần, kiểm tra FFmpeg, ổ đĩa và quyền Drive. Không ghép phiên khác để bù phần thiếu.
- **Sai quyền, hết hạn mức hoặc dịch vụ bận:** kiểm tra quyền dự án, mô hình và thanh toán. Nếu mất mạng, khởi động lại máy chủ hoặc hết phiên, kiểm tra trạng thái và chi phí trước khi chủ động thử lại. Không tự động gửi lại yêu cầu tính phí.
- **Bản ghi hoặc cài đặt vừa đổi:** tải lại, kiểm tra phạm vi mới rồi xác nhận lại. Không dùng kết quả dang dở làm biên bản hoàn chỉnh.
- [Mã tích hợp](../server/src/openaiSummary.ts) · [Kiểm thử qua HTTP](../server/test/summary-api.mjs). Với Node 22 và FFmpeg, tại `server/` chạy `npm ci`, `npm run build`, sau đó `node --test test/ai-settings.mjs test/summary-api.mjs test/openai-summary.mjs test/summary-audio.mjs test/summary-jobs.mjs`. Bộ kiểm thử dùng dữ liệu riêng và mô phỏng phản hồi nhà cung cấp, không cần khóa tính phí. Cách này kiểm tra luồng xử lý chứ không đánh giá độ chính xác nhận dạng. Khi thử dịch vụ thật, dùng bản ghi ngắn đã được phép, đối chiếu kết quả, kiểm tra chi phí rồi xóa dữ liệu thử.
