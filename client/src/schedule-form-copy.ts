import { lang } from './i18n';

const copy: Record<string, [string, string]> = {
  calendar: ['Calendar', 'Lịch họp'],
  edit: ['Edit meeting', 'Sửa lịch họp'],
  save: ['Save changes', 'Lưu thay đổi'],
  saving: ['Saving…', 'Đang lưu…'],
  zone: ['* Required · Local time', '* Bắt buộc · Giờ địa phương'],
  nameHint: ['Example: Weekly planning · Up to 120 characters', 'Ví dụ: Họp đầu tuần · Tối đa 120 ký tự'],
  dateHint: ['Example: 5 May 2030', 'Ví dụ: 05/05/2030'],
  timeHint: ['Example: 09:30', 'Ví dụ: 09:30'],
  duration: ['Minutes', 'Số phút'],
  durationHint: ['Example: 45 · 1–1440', 'Ví dụ: 45 · 1–1440'],
  audience: ['Audience (optional)', 'Đối tượng tham dự (tùy chọn)'],
  audienceHint: ['Example: Grade 10 · Up to 160 characters', 'Ví dụ: Khối 10 · Tối đa 160 ký tự'],
  description: ['Private description (optional)', 'Mô tả riêng tư (tùy chọn)'],
  descHint: ['Example: Review last week’s notes · Up to 500 characters', 'Ví dụ: Xem lại ghi chú tuần trước · Tối đa 500 ký tự'],
  important: ['Mark as important', 'Đánh dấu quan trọng'],
  importantHint: ['Example: Final exam', 'Ví dụ: Thi cuối kỳ'],
  publish: ['Show on the public calendar', 'Hiển thị trên lịch công khai'],
  publicHint: [
    'Example: Open day. Anyone can see the name, start time, duration, audience and importance. The description stays private. Guests still need an invite.',
    'Ví dụ: Ngày hội tuyển sinh. Mọi người sẽ thấy tên, giờ bắt đầu, thời lượng, đối tượng và mức độ quan trọng. Mô tả vẫn riêng tư. Khách vẫn cần lời mời.',
  ],
  access: ['Room access & media', 'Quyền vào phòng và bảo mật'],
  waitHint: ['Example: Admit guests one at a time.', 'Ví dụ: Duyệt từng khách vào phòng.'],
  e2eeHint: ['Example: A private call on desktop Chromium.', 'Ví dụ: Cuộc gọi riêng trên Chromium cho máy tính.'],
  keyHint: ['Example: •••… (hidden here). Never put a key in meeting details.', 'Ví dụ: •••… (đã ẩn). Không nhập khóa vào thông tin cuộc họp.'],
  editNote: ['Invites, waiting room and encryption won’t change.', 'Lời mời, phòng chờ và chế độ mã hóa không thay đổi.'],
  'invalid-room-name': ['Enter a name on one line (1–120 characters).', 'Nhập tên trên một dòng (1–120 ký tự).'],
  'invalid-audience': ['Use one line of up to 160 characters, without tabs.', 'Nhập tối đa 160 ký tự trên một dòng, không dùng ký tự tab.'],
  'invalid-description': ['Use up to 500 characters. Remove tabs or other control characters.', 'Nhập tối đa 500 ký tự. Xóa ký tự tab hoặc ký tự điều khiển khác.'],
  'invalid-duration': ['Enter a whole number from 1 to 1440.', 'Nhập số nguyên từ 1 đến 1440.'],
  'invalid-schedule': ['Choose a valid date and local time.', 'Chọn ngày và giờ địa phương hợp lệ.'],
  past: ['Choose a start time in the future.', 'Chọn thời điểm bắt đầu trong tương lai.'],
  'invalid-expiry': ['Start before the invite expires, or renew it under guest access.', 'Chọn giờ trước khi lời mời hết hạn hoặc gia hạn lời mời trong phần quyền tham gia.'],
  'invalid-public-text': ['Remove links, @ signs, room codes and invitation details before publishing.', 'Xóa liên kết, ký hiệu @, mã phòng và thông tin lời mời trước khi công khai.'],
  'private-key': ['Remove the room key. Share it separately.', 'Xóa khóa phòng. Hãy gửi khóa qua kênh riêng.'],
  'in-progress': ['Keep the original time and duration while the meeting is in progress.', 'Giữ nguyên giờ và thời lượng khi cuộc họp đang diễn ra.'],
  forbidden: ['Only an administrator can edit or publish meetings.', 'Chỉ quản trị viên mới có thể sửa hoặc công khai lịch họp.'],
  'not-found': ['This scheduled meeting is no longer available.', 'Không tìm thấy cuộc họp đã lên lịch này.'],
  conflict: ['The meeting changed. Check the current details before retrying.', 'Cuộc họp đã thay đổi. Kiểm tra thông tin hiện tại trước khi thử lại.'],
  failed: ['Save not confirmed. Check the calendar before retrying.', 'Chưa xác nhận được việc lưu. Kiểm tra lịch trước khi thử lại.'],
};

export function scheduleText(key: string): string {
  const pair = Object.prototype.hasOwnProperty.call(copy, key) ? copy[key] : copy.failed;
  return pair[lang() === 'vi' ? 1 : 0];
}
