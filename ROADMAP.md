# OpenRoom roadmap

[Tiếng Việt](#vi) · [Try the beta](README.md#try-it-on-one-computer) · [Contribute](CONTRIBUTING.md)

Small training teams should be able to host a multi-day class on their own server without a student directory or a new invite for every session. Before raising room size targets, we want teachers to hear questions reliably, operators to spot connection problems and recordings to survive a network failure.

## What works today

[Beta.1](https://github.com/nhhaituhpy-hue/openroom/releases/tag/v1.0.0-beta.1) supports moderated speaking, breaks, returning to the same room and segmented WebM recording. The [31-browser test](docs/distributed-qa.md) used simulated devices on an earlier build. Three steady speakers worked better than simultaneous publishing from every browser. The [routing change](https://github.com/nhhaituhpy-hue/openroom/pull/4) reduces switching in a controlled near-tie test. It does not prove that listeners hear every word under load.

## Priorities and completion criteria

These are priorities, not deadlines or guarantees. The criteria below describe evidence we still need.

### Investigating · Overlapping speech

- **Question:** Do gaps come from source switching, transport or overloaded clients? Follow [issue #2](https://github.com/nhhaituhpy-hue/openroom/issues/2).
- **Check:** Repeat the test with fewer browsers per machine and a physical microphone and listener as controls. Compare one, three and overlapping speakers on the same equipment. Track each source independently. Report received audio gaps, source changes, packet loss and CPU separately, including negative results.
- **Before claiming a fix:** publish a reproducible before/after comparison and add a regression for the cause. A successful join or a change in packet counts is not sufficient.

### Next · Device check before joining

- **Goal:** preview the camera, microphone level and connection state locally. Provide recovery guidance for missing devices and denied permissions.
- **Check:** deny access, disconnect a device, retry and cancel. Verify that cancel releases capture and no media reaches the class until the participant has permission and starts sharing. Exercise keyboard controls and a narrow phone screen.

### Configurable, not yet field-tested · Restricted school networks

- **Goal:** optional self-hosted TURN (coturn profile) with short-lived credentials can be configured today; it has not yet been tested on public NAT or real school networks.
- **Check:** compare direct media with a relay-only path on two networks. Confirm the selected candidate type and decoded audio and video at both endpoints. Publish the tested setup, failure cases and bandwidth implications without credentials.

### Planned · Recording recovery

- **Goal:** identify missing recording parts and retry only the parts the server has not confirmed.
- **Check:** interrupt an upload, lose a response after storage, run short of disk space and restart the browser. Verify that retries do not duplicate parts, that missing parts remain visible and that the recovered recording plays in order.

## How to help

- **Teachers:** [try a short class in two windows](https://github.com/nhhaituhpy-hue/openroom/issues/3). Was it clear who could turn on a microphone? Did you find the same room after a break?
- **Operators:** share a reproducible install or connectivity problem with OS, browser, version and expected vs. observed behavior. [Choose a report template](https://github.com/nhhaituhpy-hue/openroom/issues/new/choose).
- **Developers:** start with a small regression test or a documentation correction. Link the issue and include the test environment and results in the pull request. See [contribution checks](CONTRIBUTING.md).

Use fictional names. Omit room links, login codes, IP addresses and raw logs. Report security issues [privately](SECURITY.md). When a priority ships, link its evidence in the [change history](CHANGELOG.md) and update this page and the [project site](site/index.html) together.

<a id="vi"></a>

## Lộ trình phát triển

OpenRoom hướng tới các nhóm đào tạo nhỏ muốn tự quản lý lớp học nhiều ngày. Học viên không cần tài khoản riêng và có thể dùng lại liên kết cũ sau giờ nghỉ. Trước khi tăng quy mô, dự án ưu tiên để người học nghe rõ câu hỏi, kiểm tra được đường truyền và không mất bản ghi khi mạng chập chờn.

[Beta.1](https://github.com/nhhaituhpy-hue/openroom/releases/tag/v1.0.0-beta.1) đã có chức năng duyệt phát biểu, tạm nghỉ và ghi hình theo từng phần. [Bài thử 31 trình duyệt](docs/distributed-qa.md) dùng thiết bị ảo trên bản trước. [Thay đổi ở beta.1](https://github.com/nhhaituhpy-hue/openroom/pull/4) đã giảm đổi nguồn tiếng trong phép thử có mức âm gần nhau, chưa chứng minh đã hết gián đoạn khi nhiều người cùng nói.

### Ưu tiên và cách kiểm chứng

Các mục dưới đây là kế hoạch, không phải tính năng đã phát hành hay cam kết về thời hạn.

| Trạng thái | Mục tiêu | Điều kiện để đánh giá |
| --- | --- | --- |
| Đang xử lý · [#2](https://github.com/nhhaituhpy-hue/openroom/issues/2) | Giữ tiếng ổn định khi nhiều người nói | Giảm số trình duyệt trên mỗi máy, đối chiếu với mic và thiết bị nghe thật. So sánh một người, ba người và nhiều người nói chồng nhau. Công bố kết quả trước và sau theo từng nguồn tiếng, tách khoảng mất tiếng, số lần đổi nguồn, mất gói và tải CPU. Bổ sung kiểm thử để lỗi không tái diễn. |
| Tiếp theo | Kiểm tra mic, camera và kết nối trước giờ học | Thử từ chối quyền, rút thiết bị, thử lại và hủy trên điện thoại và bằng bàn phím. Hủy phải giải phóng thiết bị. Lớp chỉ nhận hình, tiếng khi người học đã có quyền và chủ động bật. |
| Đã cấu hình được, chưa thử thực tế | Kết nối từ mạng trường học | TURN tự quản (coturn) với thông tin xác thực ngắn hạn đã cấu hình được, chưa thử trên NAT công cộng hay mạng trường thật. Thử TURN, so sánh đường trực tiếp và đường chuyển tiếp. Xác nhận cả hai đầu nhận được tiếng và hình; công bố cấu hình an toàn, lỗi thường gặp và nhu cầu băng thông. |
| Dự kiến | Khôi phục bản ghi bị gián đoạn | Mô phỏng mất mạng, mất phản hồi sau khi lưu, đầy đĩa và mở lại trình duyệt. Chỉ gửi lại phần còn thiếu, không tạo bản trùng và kiểm tra phát lại đúng thứ tự. |

### Bạn có thể bắt đầu từ đâu?

Thầy cô có thể [dạy thử với hai cửa sổ](https://github.com/nhhaituhpy-hue/openroom/issues/3) và kể lại bước khó nhất. Quản trị viên có thể [báo lỗi cài đặt](https://github.com/nhhaituhpy-hue/openroom/issues/new/choose) kèm phiên bản hệ điều hành và trình duyệt. Lập trình viên có thể [gửi một bản sửa nhỏ](CONTRIBUTING.md) kèm cách tái hiện và kết quả kiểm thử. Không công khai tên thật, liên kết phòng, mã đăng nhập, địa chỉ IP hay nhật ký gốc. [Báo lỗi bảo mật riêng tư](SECURITY.md).
