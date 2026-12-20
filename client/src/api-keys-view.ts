const en = {
  title: 'Settings → API keys', account: 'Administrator account',
  intro: 'Connect an MCP client. Keys only work with ordinary rooms you own, not protected rooms or rooms owned by other hosts.',
  endpoint: 'MCP endpoint', endpointHint: 'Use this URL in your MCP client. Enter the key separately as a bearer token, never in the URL.',
  create: 'Create API key', refresh: 'Refresh', cancel: 'Cancel', save: 'Generate key',
  name: 'Key name', nameHint: 'Example: Class calendar · 1–64 characters. Do not include secrets.',
  days: 'Expires after (days)', daysHint: 'Example: 30 days. Choose 1–365 days.',
  scopes: 'Permissions', choose: 'Select only what your client needs.',
  read: 'Read rooms', readHint: 'List rooms and view details, without invitation links or QR codes.',
  write: 'Manage rooms', writeHint: 'Create, reschedule and cancel rooms.',
  publish: 'Publish schedule', publishHint: 'Allow new sessions on the public board. Requires Manage rooms.',
  invites: 'Manage invitations', invitesHint: 'Create or rotate an invitation, or get the current guest link and QR code.',
  empty: 'No API keys yet.', activity: 'Recent activity', quiet: 'No activity yet.', room: 'Room',
  created: 'Created', expires: 'Expires', used: 'Last used', never: 'Never',
  active: 'Active', expired: 'Expired', revoked: 'Revoked', rotate: 'Rotate', revoke: 'Revoke',
  rotateTitle: 'Rotate this key?', revokeTitle: 'Revoke this key?',
  rotateInfo: 'The current key will stop working immediately. The replacement keeps the same permissions and expiry. Update your client with the new key.',
  revokeInfo: 'Clients using this key will lose access immediately. This cannot be undone.',
  secretTitle: 'Save your API key now', copy: 'Copy key', done: 'Close',
  secretInfo: 'This is the only time you can see the key. Save it in a password manager before closing or switching tabs. Never share it in chat or screenshots.',
  copied: 'Key copied.', manual: 'Copy failed. Select the key above and copy it manually.',
  loading: 'Loading API keys…', working: 'Saving…', success: 'Key revoked.',
  lost: 'The key is no longer visible. If you did not save it, rotate it before use.',
  uncertain: 'Could not confirm the change. Refresh the key list before trying again.',
  failed: 'Could not load keys. Select Refresh to try again.',
  'invalid-name': 'Enter 1–64 characters without control characters.',
  'invalid-expiry': 'Enter a whole number of days from 1 to 365.',
  'invalid-scopes': 'Select at least one permission. Publishing also requires Manage rooms.',
  unauthorized: 'Your session has expired. Sign in again.', limit: 'Key limit reached. Revoke an unused key first.',
  'not-found': 'This key is no longer available. Refresh the list.',
  storage: 'Could not access key storage. Refresh the list before trying again.',
  'invalid-request': 'Check your selections and try again.',
};
export type Message = keyof typeof en;
const vi: Record<Message, string> = {
  title: 'Cài đặt → Khóa API', account: 'Tài khoản quản trị',
  intro: 'Kết nối ứng dụng MCP. Khóa chỉ dùng được với phòng thường do bạn tạo, không áp dụng cho phòng được bảo vệ hoặc phòng của người khác.',
  endpoint: 'Địa chỉ MCP', endpointHint: 'Dán địa chỉ này vào ứng dụng MCP. Nhập khóa riêng dưới dạng Bearer token, không thêm vào địa chỉ.',
  create: 'Tạo khóa API', refresh: 'Làm mới', cancel: 'Hủy', save: 'Tạo khóa',
  name: 'Tên khóa', nameHint: 'Ví dụ: Lịch lớp học · 1–64 ký tự. Không nhập thông tin bí mật.',
  days: 'Thời hạn (ngày)', daysHint: 'Ví dụ: 30 ngày. Chọn từ 1 đến 365 ngày.',
  scopes: 'Quyền truy cập', choose: 'Chỉ chọn các quyền ứng dụng cần dùng.',
  read: 'Xem phòng', readHint: 'Xem danh sách và chi tiết phòng, không bao gồm liên kết mời hoặc mã QR.',
  write: 'Quản lý phòng', writeHint: 'Tạo phòng, đổi lịch và hủy phòng.',
  publish: 'Công khai lịch', publishHint: 'Cho phép đăng buổi mới lên bảng công khai. Cần chọn Quản lý phòng.',
  invites: 'Quản lý lời mời', invitesHint: 'Tạo hoặc thay liên kết mời, lấy liên kết hiện tại và mã QR cho khách.',
  empty: 'Chưa có khóa API.', activity: 'Hoạt động gần đây', quiet: 'Chưa có hoạt động.', room: 'Phòng',
  created: 'Ngày tạo', expires: 'Hết hạn', used: 'Lần dùng gần nhất', never: 'Chưa dùng',
  active: 'Đang hoạt động', expired: 'Đã hết hạn', revoked: 'Đã thu hồi', rotate: 'Thay khóa', revoke: 'Thu hồi',
  rotateTitle: 'Thay khóa này?', revokeTitle: 'Thu hồi khóa này?',
  rotateInfo: 'Khóa cũ sẽ ngừng hoạt động ngay. Khóa mới giữ nguyên quyền và thời điểm hết hạn. Hãy cập nhật khóa mới trong ứng dụng.',
  revokeInfo: 'Ứng dụng dùng khóa này sẽ mất quyền truy cập ngay. Bạn không thể hoàn tác thao tác này.',
  secretTitle: 'Lưu khóa API ngay', copy: 'Sao chép khóa', done: 'Đóng',
  secretInfo: 'Khóa chỉ hiển thị lần này. Hãy lưu vào trình quản lý mật khẩu trước khi đóng hoặc chuyển thẻ. Không chia sẻ khóa qua tin nhắn hay ảnh chụp màn hình.',
  copied: 'Đã sao chép khóa.', manual: 'Không thể sao chép tự động. Hãy chọn khóa ở trên và sao chép thủ công.',
  loading: 'Đang tải khóa API…', working: 'Đang lưu…', success: 'Đã thu hồi khóa.',
  lost: 'Khóa không còn hiển thị. Nếu chưa lưu, hãy thay khóa trước khi sử dụng.',
  uncertain: 'Chưa xác nhận được thay đổi. Hãy làm mới danh sách khóa trước khi thử lại.',
  failed: 'Không tải được danh sách khóa. Chọn Làm mới để thử lại.',
  'invalid-name': 'Nhập từ 1 đến 64 ký tự, không dùng ký tự điều khiển.',
  'invalid-expiry': 'Nhập số ngày từ 1 đến 365, không dùng số thập phân.',
  'invalid-scopes': 'Chọn ít nhất một quyền. Công khai lịch cần thêm quyền Quản lý phòng.',
  unauthorized: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', limit: 'Đã đạt giới hạn khóa. Hãy thu hồi khóa không còn dùng.',
  'not-found': 'Khóa này không còn khả dụng. Hãy làm mới danh sách.',
  storage: 'Không truy cập được kho khóa. Hãy làm mới danh sách trước khi thử lại.',
  'invalid-request': 'Kiểm tra các lựa chọn rồi thử lại.',
};
export const messages = { en, vi };

const activity = new Map<string, [string, string]>([
  ['create', ['Create key', 'Tạo khóa']], ['rotate', ['Rotate key', 'Thay khóa']],
  ['revoke', ['Revoke key', 'Thu hồi khóa']], ['auth', ['Authentication', 'Xác thực']],
  ['ok', ['Success', 'Thành công']], ['unauthorized', ['Unauthorized', 'Không được phép']],
  ['rate-limited', ['Rate limited', 'Quá nhiều yêu cầu']], ['forbidden', ['Forbidden', 'Không đủ quyền']],
  ['unknown', ['Unknown', 'Không xác định']], ['not-found', ['Not found', 'Không tìm thấy']],
  ['invalid-request', ['Invalid request', 'Yêu cầu không hợp lệ']],
]);
export function activityLabel(code: string, language: 'en' | 'vi') {
  return activity.get(code)?.[language === 'vi' ? 1 : 0] ?? code;
}

// Only these fixed labels and identifiers are templated. API data goes into text nodes.
function permission(id: 'read' | 'write' | 'invites' | 'publish', scope: string) {
  return `<label class="key-choice">
    <span data-keys="${id}"></span><code>${scope}</code>
    <input id="key-${id}" type="checkbox" value="${scope}" ${id === 'read' ? 'checked' : ''}
      aria-invalid="false" aria-describedby="key-${id}-hint">
    <small id="key-${id}-hint" class="field-example" data-keys="${id}Hint"></small>
  </label>`;
}

export const template = `
  <div class="section-head">
    <div><small class="key-account" data-keys="account"></small><h2 id="key-title" tabindex="-1" data-keys="title"></h2></div>
    <div class="key-actions">
      <button type="button" class="ghost" id="key-refresh"><span data-icon="refresh-cw"></span><span data-keys="refresh"></span></button>
      <button type="button" class="primary" id="key-create" aria-controls="key-form" aria-expanded="false"><span data-icon="code"></span><span data-keys="create"></span></button>
    </div>
  </div>
  <p data-keys="intro"></p>
  <div class="key-connect">
    <strong data-keys="endpoint"></strong> <code id="key-endpoint" dir="ltr"></code>
    <small class="field-example" data-keys="endpointHint"></small>
  </div>
  <form id="key-form" hidden class="edit-form" method="post" autocomplete="off" novalidate>
    <div class="key-fields">
      <label><span data-keys="name"></span>
        <input id="key-name" required type="text" autocomplete="off" spellcheck="false" aria-invalid="false" aria-describedby="key-name-hint">
        <small id="key-name-hint" class="field-example" data-keys="nameHint"></small>
        <span class="field-error" id="key-name-error" role="alert"></span>
      </label>
      <label><span data-keys="days"></span>
        <input id="key-days" required type="number" min="1" max="365" step="1" value="30" inputmode="numeric" aria-invalid="false" aria-describedby="key-days-hint">
        <small id="key-days-hint" class="field-example" data-keys="daysHint"></small>
        <span class="field-error" id="key-days-error" role="alert"></span>
      </label>
    </div>
    <fieldset><legend data-keys="scopes"></legend><small data-keys="choose"></small>
      <div class="key-choices">
        ${permission('read', 'rooms:read')}${permission('write', 'rooms:write')}${permission('invites', 'invites:write')}${permission('publish', 'schedule:publish')}
      </div>
      <span class="field-error" id="key-scopes-error" role="alert"></span>
    </fieldset>
    <div class="key-actions">
      <button type="submit" id="key-save" class="primary" data-keys="save"></button>
      <button type="button" id="key-cancel" class="ghost" data-keys="cancel"></button>
    </div>
  </form>
  <p id="key-notice" role="status"></p>
  <p id="key-load" role="status"></p>
  <div id="key-list"></div>
  <details id="key-history"><summary data-keys="activity"></summary><div id="key-audit"></div></details>
  <dialog id="key-confirm" aria-labelledby="key-question" aria-describedby="key-target key-warning">
    <h2 id="key-question"></h2><p id="key-target"></p><p id="key-warning"></p>
    <p id="key-feedback" role="alert"></p>
    <div class="dialog-actions">
      <button type="button" id="key-back" class="ghost" data-keys="cancel" autofocus></button>
      <button type="button" id="key-accept" class="primary"></button>
    </div>
  </dialog>
  <dialog id="key-result" aria-labelledby="key-secret-title" aria-describedby="key-secret-info">
    <h2 id="key-secret-title" data-keys="secretTitle"></h2>
    <p id="key-secret-info" data-keys="secretInfo"></p>
    <code id="key-secret" dir="ltr" translate="no" tabindex="0"></code>
    <p id="key-copied" role="status"></p>
    <div class="dialog-actions">
      <button type="button" class="ghost" id="key-done" data-keys="done"></button>
      <button type="button" class="primary" id="key-copy" autofocus><span data-icon="copy"></span><span data-keys="copy"></span></button>
    </div>
  </dialog>`;
