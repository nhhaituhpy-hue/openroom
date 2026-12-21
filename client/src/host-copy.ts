import { lang } from './i18n';

const copy = {
  searchHint: ['Example: Weekly planning', 'Ví dụ: Kế hoạch tuần'],
  joinHint: ['Example: ABC… or a guest link', 'Ví dụ: ABC… hoặc liên kết mời khách'],
  endHint: ['Example: 5 May 2030, 17:00 (local time)', 'Ví dụ: 05/05/2030, 17:00 (giờ địa phương)'],
  waitHint: ['Example: Admit guests one at a time.', 'Ví dụ: Duyệt từng khách vào phòng.'],
  rooms: ['Rooms', 'Danh sách phòng'],
  all: ['All', 'Tất cả'],
  mine: ['My rooms', 'Phòng của tôi'],
  department: ['Other rooms in my department', 'Phòng khác trong bộ phận'],
  mineLabel: ['My room', 'Phòng của tôi'],
  departmentLabel: ['Department room', 'Phòng của bộ phận'],
  none: ['No other rooms in this department.', 'Chưa có phòng khác trong bộ phận này.'],
  showAll: ['Show all rooms', 'Xem tất cả phòng'],
  reschedule: ['Reschedule', 'Đổi lịch'],
  timeNote: ['Only the start and duration will change. The session stays private.', 'Chỉ thay đổi thời điểm bắt đầu và thời lượng. Lịch vẫn ở chế độ riêng tư.'],
  forbidden: ['You can no longer change this schedule. Refresh the room list.', 'Bạn không còn quyền đổi lịch này. Hãy tải lại danh sách phòng.'],
  stale: ['The room changed. Close this dialog and refresh the room list before editing.', 'Phòng đã thay đổi. Hãy đóng hộp thoại và tải lại danh sách phòng trước khi sửa.'],
  manager: ['Department manager', 'Quản lý bộ phận'],
  host: ['Host', 'Chủ phòng'],
  activate: ['Set your password', 'Đặt mật khẩu'],
  activationNote: ['Use this link once, then sign in with your email and new password.', 'Liên kết này chỉ dùng một lần. Sau khi đặt mật khẩu, hãy đăng nhập bằng email và mật khẩu mới.'],
  change: ['Change password', 'Đổi mật khẩu'],
  changeNote: ['This signs you out on all devices, including this one. Sign in again with the new password.', 'Bạn sẽ đăng xuất trên mọi thiết bị, kể cả thiết bị này. Hãy đăng nhập lại bằng mật khẩu mới.'],
  current: ['Current password', 'Mật khẩu hiện tại'],
  currentHint: ['Example: •••… · Your sign-in password', 'Ví dụ: •••… · Mật khẩu bạn đang dùng để đăng nhập'],
  password: ['New password', 'Mật khẩu mới'],
  passwordHint: ['Example: •••… · 15–128 characters, at least 6 distinct.', 'Ví dụ: •••… · 15–128 ký tự, ít nhất 6 ký tự khác nhau.'],
  repeat: ['Confirm new password', 'Xác nhận mật khẩu mới'],
  repeatHint: ['Example: •••… · Repeat the new password exactly.', 'Ví dụ: •••… · Nhập lại chính xác mật khẩu mới.'],
  required: ['Enter your current password.', 'Nhập mật khẩu hiện tại.'],
  weak: ['Use a unique password with 15–128 characters and at least 6 distinct characters.', 'Dùng mật khẩu khó đoán gồm 15–128 ký tự, trong đó có ít nhất 6 ký tự khác nhau.'],
  different: ['Choose a password different from the current one.', 'Chọn mật khẩu khác với mật khẩu hiện tại.'],
  mismatch: ['The passwords must match.', 'Hai mật khẩu phải trùng nhau.'],
  incorrect: ['Check your current password.', 'Kiểm tra lại mật khẩu hiện tại.'],
  invalidLink: ['This link is invalid, expired or already used. Ask your administrator for a new link.', 'Liên kết không hợp lệ, đã hết hạn hoặc đã được sử dụng. Hãy xin liên kết mới từ quản trị viên.'],
  inactive: ['This account is unavailable. Contact your administrator.', 'Tài khoản này không khả dụng. Hãy liên hệ quản trị viên.'],
  limited: ['Too many attempts. Please try again later.', 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.'],
  unconfirmed: ['Could not confirm the change. Try signing in before retrying.', 'Chưa xác nhận được thay đổi. Hãy kiểm tra bằng cách đăng nhập trước khi thử lại.'],
  signIn: ['Back to sign-in', 'Quay lại đăng nhập'],
  savePassword: ['Set password', 'Đặt mật khẩu'],
  saving: ['Saving…', 'Đang lưu…'],
};
export type HostKey = keyof typeof copy;
export const hostText = (key: HostKey): string => copy[key][lang() === 'vi' ? 1 : 0];

export function translateHost() {
  document.querySelectorAll<HTMLElement>('[data-host]').forEach(el => {
    el.textContent = hostText(el.dataset.host as HostKey);
  });
}
