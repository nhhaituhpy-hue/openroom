export const words = {
  title: ['Accounts & Departments', 'Tài khoản & Bộ phận'],
  intro: ['Create a department, then add accounts. Share activation links privately. No mail server is needed.',
    'Tạo bộ phận rồi thêm tài khoản. Gửi riêng liên kết kích hoạt cho từng người. Không cần máy chủ email.'],
  refresh: ['Refresh', 'Làm mới'],
  accounts: ['Accounts', 'Tài khoản'], departments: ['Departments', 'Bộ phận'],
  rooms: ['Room handover', 'Bàn giao phòng'], audit: ['Activity log', 'Nhật ký hoạt động'],
  addDepartment: ['Create department', 'Tạo bộ phận'], addAccount: ['Create account', 'Tạo tài khoản'],
  editDepartment: ['Edit department', 'Sửa bộ phận'], editAccount: ['Edit account', 'Sửa tài khoản'],
  edit: ['Edit', 'Sửa'], save: ['Save changes', 'Lưu thay đổi'], cancel: ['Cancel', 'Hủy'],
  policy: ['Host sign-in', 'Đăng nhập của chủ phòng'],
  managed: ['Administrator and active accounts only', 'Chỉ quản trị viên và tài khoản đang hoạt động'],
  domains: ['Active accounts and allowed domains', 'Tài khoản đang hoạt động và tên miền được phép'],
  restrict: ['Require accounts', 'Yêu cầu tài khoản'], allow: ['Allow domain sign-in', 'Cho phép đăng nhập theo tên miền'],
  restrictNote: ['Hosts who use a domain but have no active account will lose access. The administrator keeps access.',
    'Chủ phòng đăng nhập theo tên miền nhưng không có tài khoản đang hoạt động sẽ mất quyền truy cập. Quản trị viên vẫn đăng nhập được.'],
  allowNote: ['People from allowed domains may sign in without a managed account. Locked and pending accounts stay blocked.',
    'Người thuộc tên miền được phép có thể đăng nhập mà không cần tài khoản do quản trị viên tạo. Tài khoản bị khóa hoặc chờ kích hoạt vẫn bị chặn.'],
  search: ['Find an account', 'Tìm tài khoản'], searchHint: ['Example: a name, email or department', 'Ví dụ: tên, email hoặc bộ phận'],
  name: ['Full name', 'Họ và tên'], nameHint: ['Example: Minh An', 'Ví dụ: Minh An'],
  deptName: ['Department name', 'Tên bộ phận'], deptHint: ['Example: Design', 'Ví dụ: Thiết kế'],
  email: ['Sign-in email', 'Email đăng nhập'], emailHint: ['Example: an@example.com', 'Ví dụ: an@example.com'],
  department: ['Department', 'Bộ phận'], departmentHint: ['Example: Design. This cannot be changed later.', 'Ví dụ: Thiết kế. Không thể đổi sau khi tạo.'],
  role: ['Role', 'Vai trò'], host: ['Host', 'Chủ phòng'], manager: ['Department manager', 'Quản lý bộ phận'],
  roleHint: ['Example: a host manages their own rooms. A manager also manages other rooms in the department, except protected rooms.',
    'Ví dụ: chủ phòng quản lý phòng của mình. Quản lý bộ phận còn quản lý các phòng khác trong bộ phận, trừ phòng được bảo vệ.'],
  select: ['Choose…', 'Chọn…'], owner: ['New owner', 'Chủ phòng mới'],
  previousOwner: ['Previous owner', 'Chủ phòng trước'],
  ownerHint: ['Example: an active colleague in the same department', 'Ví dụ: đồng nghiệp có tài khoản đang hoạt động trong cùng bộ phận'],
  active: ['Active', 'Đang hoạt động'], pending: ['Pending activation', 'Chờ kích hoạt'], locked: ['Locked', 'Đã khóa'],
  disabled: ['Department disabled', 'Bộ phận đã tắt'], disable: ['Disable', 'Tắt bộ phận'], enable: ['Enable', 'Bật bộ phận'],
  lock: ['Lock', 'Khóa'], unlock: ['Unlock', 'Mở khóa'], reset: ['Reset password', 'Đặt lại mật khẩu'],
  reissue: ['New activation link', 'Cấp lại liên kết'], revoke: ['Revoke sessions', 'Thu hồi phiên đăng nhập'],
  disableNote: ['All members will be signed out and unable to sign in until the department is enabled.',
    'Mọi thành viên sẽ bị đăng xuất và không thể đăng nhập cho đến khi bật lại bộ phận.'],
  enableNote: ['Active members can sign in again.', 'Thành viên có tài khoản đang hoạt động có thể đăng nhập lại.'],
  lockNote: ['Sign this person out and block sign-in. Rooms are not transferred.', 'Đăng xuất và chặn đăng nhập của người này. Các phòng không tự chuyển chủ.'],
  unlockNote: ['Restore access if the account and department are active.', 'Khôi phục quyền truy cập nếu tài khoản và bộ phận đang hoạt động.'],
  resetNote: ['End existing sessions and invalidate the old password and activation link. Share the new link privately.',
    'Kết thúc các phiên đăng nhập và vô hiệu hóa mật khẩu, liên kết cũ. Hãy gửi riêng liên kết mới.'],
  revokeNote: ['Sign this person out on all devices without changing the password.', 'Đăng xuất người này trên mọi thiết bị mà không đổi mật khẩu.'],
  editNote: ['Changing permissions can end existing sessions.', 'Thay đổi quyền có thể kết thúc các phiên đăng nhập hiện tại.'],
  transfer: ['Transfer room', 'Bàn giao phòng'], review: ['Review handover', 'Xem lại bàn giao'],
  transferNote: ['The new owner will control this room. The previous owner may lose access.',
    'Chủ phòng mới sẽ quản lý phòng này. Chủ phòng trước có thể mất quyền truy cập.'],
  roomNote: ['Only idle, private department rooms without end-to-end encryption are listed.',
    'Chỉ liệt kê phòng riêng của bộ phận đang trống, không có phiên đang chạy hoặc tạm nghỉ và không mã hóa đầu cuối.'],
  noRecipient: ['No other active account in this department.', 'Bộ phận này chưa có tài khoản khác đang hoạt động.'],
  noRooms: ['No eligible rooms. Refresh after the session ends.', 'Không có phòng đủ điều kiện. Làm mới sau khi buổi kết thúc.'],
  noDept: ['Create or enable a department first.', 'Hãy tạo hoặc bật một bộ phận trước.'],
  noAccounts: ['No accounts yet.', 'Chưa có tài khoản.'], noMatches: ['No match. Try another search.', 'Không tìm thấy. Hãy thử từ khóa khác.'],
  noAudit: ['No activity yet.', 'Chưa có hoạt động.'],
  activation: ['One-time activation link', 'Liên kết kích hoạt dùng một lần'],
  private: ['Share only with the intended recipient. Anyone with this link can set the password. Closing this dialog does not revoke the link, but you cannot view it again.',
    'Chỉ gửi cho đúng người nhận. Ai có liên kết này cũng có thể đặt mật khẩu. Đóng hộp thoại không làm mất hiệu lực liên kết, nhưng bạn sẽ không thể xem lại.'],
  expires: ['Expires', 'Hết hạn'], copy: ['Copy link', 'Sao chép liên kết'], copied: ['Link copied', 'Đã sao chép liên kết'],
  manual: ['Select and copy the link manually.', 'Hãy chọn và sao chép liên kết thủ công.'], clear: ['Close', 'Đóng'],
  loading: ['Loading…', 'Đang tải…'], saving: ['Saving…', 'Đang lưu…'], saved: ['Changes saved.', 'Đã lưu thay đổi.'],
  failed: ['Could not load the list. Please refresh.', 'Không tải được danh sách. Hãy làm mới.'],
  uncertain: ['Change not confirmed. Refresh and check the activity log before retrying.', 'Chưa xác nhận được thay đổi. Hãy làm mới và kiểm tra nhật ký trước khi thử lại.'],
  'invalid-name': ['Enter a name of 1–80 characters.', 'Nhập tên từ 1 đến 80 ký tự.'],
  'invalid-email': ['Enter a valid email address.', 'Nhập địa chỉ email hợp lệ.'],
  'duplicate-email': ['This email is already in use.', 'Email này đã được sử dụng.'],
  'legacy-owner': ['This email owns personal rooms. Use another email.', 'Email này đã sở hữu phòng cá nhân. Hãy dùng email khác.'],
  'reserved-email': ['Use an email other than the administrator’s.', 'Dùng email khác với email của quản trị viên.'],
  'invalid-role': ['Choose a role.', 'Chọn vai trò.'], 'invalid-owner': ['Choose an active account in this department.', 'Chọn tài khoản đang hoạt động trong bộ phận này.'],
  'duplicate-department': ['This department name is already in use.', 'Tên bộ phận này đã được sử dụng.'],
  'invalid-department': ['Choose an enabled department.', 'Chọn bộ phận đang hoạt động.'],
  'stale-directory': ['The list has changed. Close and refresh before trying again.', 'Danh sách đã thay đổi. Hãy đóng và làm mới trước khi thử lại.'],
  'room-busy': ['Room in use. Wait for the session to end.', 'Phòng đang được sử dụng. Hãy chờ buổi kết thúc.'],
  'account-disabled': ['Enable the account and department first.', 'Hãy mở khóa tài khoản và bật bộ phận trước.'],
  'rate-limited': ['Too many attempts. Try again later.', 'Quá nhiều yêu cầu. Vui lòng thử lại sau.'],
  forbidden: ['This action is not allowed.', 'Thao tác này không được phép.'],
  account: ['Account', 'Tài khoản'], activate: ['Activation', 'Kích hoạt'], 'change-password': ['Password change', 'Đổi mật khẩu'],
} as const;
export type Word = keyof typeof words;

export const template = `
  <div class="section-head"><h2 id="dir-title" tabindex="-1"><span class="ico" data-icon="users"></span><span data-dir="title"></span></h2>
    <button type="button" id="dir-refresh" class="ghost" data-dir="refresh"></button></div>
  <p data-dir="intro"></p>
  <p id="dir-status" role="status"></p>
  <div id="dir-body" hidden>
    <div class="dir-line dir-policy"><div><strong data-dir="policy"></strong><p id="dir-policy-state"></p></div>
      <button type="button" id="dir-policy" class="tonal"></button></div>
    <div id="dir-tools" class="dir-line">
      <div id="dir-views" class="dir-line"></div>
      <div class="dir-line">
        <button type="button" id="dir-department-add" class="tonal" data-dir="addDepartment"></button>
        <button type="button" id="dir-account-add" class="primary" data-dir="addAccount"></button>
      </div>
    </div>
    <div id="dir-filter"><label for="dir-search" data-dir="search"></label>
      <input id="dir-search" type="search" autocomplete="off" aria-describedby="dir-search-hint">
      <small id="dir-search-hint" data-dir="searchHint"></small></div>
    <p id="dir-note"></p>
    <div id="dir-list"></div>
  </div>
  <dialog id="dir-dialog" aria-labelledby="dir-heading" aria-describedby="dir-target dir-detail">
    <form id="dir-form" novalidate autocomplete="off">
      <h2 id="dir-heading"></h2><strong id="dir-target"></strong><p id="dir-detail"></p>
      <div hidden><label for="dir-name" data-dir="name"></label>
        <input id="dir-name" required maxlength="80" aria-describedby="dir-name-hint">
        <small id="dir-name-hint" data-dir="nameHint"></small></div>
      <div hidden><label for="dir-email" data-dir="email"></label>
        <input id="dir-email" required type="email" maxlength="254" autocapitalize="none" spellcheck="false" aria-describedby="dir-email-hint">
        <small id="dir-email-hint" data-dir="emailHint"></small></div>
      <div hidden><label for="dir-department" data-dir="department"></label>
        <select id="dir-department" required aria-describedby="dir-department-hint"></select>
        <small id="dir-department-hint" data-dir="departmentHint"></small></div>
      <div hidden><label for="dir-role" data-dir="role"></label>
        <select id="dir-role" required aria-describedby="dir-role-hint"><option value="host" data-dir="host"></option><option value="manager" data-dir="manager"></option></select>
        <small id="dir-role-hint" data-dir="roleHint"></small></div>
      <div hidden><label for="dir-owner" data-dir="owner"></label>
        <select id="dir-owner" required aria-describedby="dir-owner-hint"></select>
        <small id="dir-owner-hint" data-dir="ownerHint"></small></div>
      <p role="alert" id="dir-error"></p>
      <div class="dialog-actions"><button id="dir-cancel" type="button" autofocus class="ghost" data-dir="cancel"></button>
        <button id="dir-submit" type="submit" class="primary"></button></div>
    </form>
  </dialog>
  <dialog id="dir-result" aria-labelledby="dir-result-heading" aria-describedby="dir-private">
    <div class="dialog-head">
      <h2 id="dir-result-heading" data-dir="activation"></h2>
      <button type="button" id="dir-close" class="ghost" aria-labelledby="dir-clear"><span data-icon="x"></span></button>
    </div>
    <strong id="dir-recipient"></strong>
    <p id="dir-private" data-dir="private"></p><p id="dir-expiry"></p>
    <code id="dir-link" tabindex="0"></code><p role="status" id="dir-copy-status"></p>
    <div class="dialog-actions"><button type="button" class="ghost" id="dir-clear" data-dir="clear"></button>
      <button type="button" class="primary" autofocus id="dir-copy" data-dir="copy"></button></div>
  </dialog>`;
