// Lightweight i18n for the OpenRoom client. English is the default for the
// international audience; Vietnamese is built in and auto-detected. The user
// can switch at any time (persisted in localStorage).

export type Lang = 'en' | 'vi';

const MESSAGES: Record<Lang, Record<string, string>> = {
  en: {
    // Join screen
    tagline: 'Self-hosted meeting rooms · Limit by yourself',
    'tab.guest': '🎓 Join with invite code',
    'tab.host': '👨‍🏫 Host (Teacher)',
    'guest.code.label': 'Invite code',
    'guest.code.ph': 'e.g. U2UXCB5X',
    'guest.name.label': 'Your name',
    'guest.name.ph': 'Full name',
    'guest.join': 'Join room',
    'host.email.label': 'Business email',
    'host.email.ph': 'you@cnsvn.com',
    'host.sendOtp': 'Send OTP',
    'host.otp.hint': 'We sent a 6-digit code to your email (it expires in a few minutes).',
    'host.otp.label': 'OTP code',
    'host.otp.ph': '6 digits',
    'host.verify': 'Verify',
    'host.resend': 'Resend code',
    'host.loggedIn': '✅ Logged in.',
    'host.createRoom': 'Create a new room',
    'room.inviteCode': 'Invite code:',
    'room.inviteUrl': 'Invite link:',
    'room.copy': 'Copy',
    'room.joinNow': 'Join room now',

    // Meeting screen
    'invite.code': 'Invite code:',
    'people.count': 'people',
    'toggle.chat': '💬 Chat',
    'toggle.people': '👥 People',
    'listen.banner': 'You’re in listen-only mode. Click “Raise hand” to turn on your mic & camera.',
    'raise.hand': '✋ Raise hand',
    'raise.waiting': '✋ Waiting for approval…',
    'mic.title': 'Toggle microphone',
    'cam.title': 'Toggle camera',
    'share.title': 'Share screen',
    'leave.title': 'Leave room',
    'panel.chat': 'Chat',
    'panel.people': 'People',
    'chat.ph': 'Message…',
    'chat.send': 'Send',

    // People list
    you: 'You',
    'role.host': 'Host',
    'role.guest': 'Guest',
    'role.host.self': 'Host (you)',
    'role.guest.self': 'Guest (you)',
    'hand.waiting': '✋ waiting',
    approve: 'Approve',
    revoke: 'Mute',
    'system.raise': 'requests to speak',

    // Flow status / errors
    connecting: 'Connecting…',
    'conn.timeout': 'Connection timed out.',
    'conn.unreachable': 'Cannot reach the server: {msg}',
    'conn.lost': 'Connection lost — please rejoin.',
    'sending.code': 'Sending code…',
    verifying: 'Verifying…',
    'creating.room': 'Creating room…',
    'invalid.email': 'Invalid email.',
    'enter.invite': 'Enter the invite code.',
    'enter.name': 'Enter your name.',
    'enter.otp': 'Enter the OTP code.',
    'err.unreachable': 'Could not reach the server.',
    'err.unexpected': 'Join failed (unexpected response).',
    'system': 'System',
    'room.name.default': 'Meeting',

    // Join errors
    'err.invalid-room-id': 'Invalid room name.',
    'err.missing-display-name': 'Enter your name.',
    'err.invalid-invite': 'Invalid or expired invite code.',
    'err.unauthorized': 'Session invalid — please log in again.',
    'err.forbidden': 'You don’t have access to this room.',
    'err.room-not-found': 'Room not found.',
    'err.room-full': 'This room is full.',
    'err.not-authorized': 'You are not allowed to speak yet.',
    'err.internal-error': 'Server error.',
    'err.fallback': 'Could not join: {code}',

    // API errors
    'api.email-not-allowed': 'This email is not from an allowed business domain.',
    'api.admin-not-configured': 'System not configured — open /admin to set up.',
    'api.rate-limited': 'Too many requests — wait a moment and retry.',
    'api.invalid-code': 'Incorrect OTP code.',
    'api.expired': 'OTP code expired — request a new one.',
    'api.too-many-attempts': 'Too many wrong attempts — request a new code.',
    'api.email-send-failed': 'Could not send email — check the Resend configuration.',
    'api.invalid-email': 'Invalid email.',
    'api.fallback': 'Error: {code}',

    // Admin
    'admin.setup.title': 'Set up OpenRoom',
    'admin.setup.tagline': 'First-run configuration. Set the admin email and the business domains allowed to host rooms.',
    'admin.email.label': 'Admin email',
    'admin.email.ph': 'admin@cnsvn.com',
    'admin.domains.label': 'Business domains',
    'admin.domains.hint': '(comma-separated; * = any domain)',
    'admin.domains.ph': 'cnsvn.com, cnsvn.vn',
    'admin.resend.label': 'Resend API key',
    'admin.resend.hint': '(leave empty if RESEND_API_KEY is already set)',
    'admin.resend.ph': 're_...',
    'admin.from.label': 'From email',
    'admin.from.hint': '(optional)',
    'admin.from.ph': 'OpenRoom <onboarding@resend.dev>',
    'admin.save': 'Save configuration',
    'admin.login.title': 'OpenRoom Admin',
    'admin.login.tagline': 'Log in with the admin email.',
    'admin.login.send': 'Send OTP',
    'admin.login.verify': 'Verify',
    'admin.dash.logout': 'Log out',
    'admin.dash.config': 'Business configuration',
    'admin.dash.rooms': 'Meeting rooms',
    'admin.dash.refresh': '↻ Refresh',
    'admin.cfg.email': 'Admin email',
    'admin.cfg.domains': 'Allowed domains',
    'admin.cfg.from': 'From email',
    'admin.cfg.resend': 'Resend',
    'admin.cfg.resend.on': '✅ Configured',
    'admin.cfg.resend.off': '⚠️ Not configured (OTP email will fail)',
    'admin.empty': 'No rooms yet.',
    'admin.copy': 'Copy code',
    'admin.close': 'Close',
    'admin.close.confirm': 'Close this room? Everyone will be disconnected.',
    'admin.err.missing.email': 'Enter the admin email.',
    'admin.err.missing.domains': 'Enter at least one domain (or * for any).',
    'admin.err.saving': 'Saving…',
    'admin.err.unreachable': 'Could not reach the server.',
    'admin.err.not.admin': 'This account is not an admin.',
    'admin.err.sending': 'Sending code…',
    'admin.err.verifying': 'Verifying…',
  },

  vi: {
    tagline: 'Phòng họp tự host · Giới hạn — do bạn đặt',
    'tab.guest': '🎓 Tham gia bằng mã mời',
    'tab.host': '👨‍🏫 Host (Giáo viên)',
    'guest.code.label': 'Mã mời',
    'guest.code.ph': 'VD: U2UXCB5X',
    'guest.name.label': 'Tên của bạn',
    'guest.name.ph': 'Họ và tên',
    'guest.join': 'Vào phòng',
    'host.email.label': 'Email doanh nghiệp',
    'host.email.ph': 'you@cnsvn.com',
    'host.sendOtp': 'Gửi mã OTP',
    'host.otp.hint': 'Đã gửi mã xác thực 6 số tới email của bạn (hết hạn sau vài phút).',
    'host.otp.label': 'Mã OTP',
    'host.otp.ph': '6 chữ số',
    'host.verify': 'Xác nhận',
    'host.resend': 'Gửi lại mã',
    'host.loggedIn': '✅ Đăng nhập thành công.',
    'host.createRoom': 'Tạo phòng học mới',
    'room.inviteCode': 'Mã mời:',
    'room.inviteUrl': 'Link mời:',
    'room.copy': 'Copy',
    'room.joinNow': 'Vào phòng ngay',

    'invite.code': 'Mã mời:',
    'people.count': 'người',
    'toggle.chat': '💬 Chat',
    'toggle.people': '👥 Mọi người',
    'listen.banner': 'Bạn đang ở chế độ xem (nghe). Bấm “Xin phát biểu” để bật mic/camera.',
    'raise.hand': '✋ Xin phát biểu',
    'raise.waiting': '✋ Đang chờ duyệt…',
    'mic.title': 'Bật/tắt mic',
    'cam.title': 'Bật/tắt camera',
    'share.title': 'Chia sẻ màn hình',
    'leave.title': 'Rời phòng',
    'panel.chat': 'Chat',
    'panel.people': 'Mọi người',
    'chat.ph': 'Tin nhắn…',
    'chat.send': 'Gửi',

    you: 'Bạn',
    'role.host': 'Host',
    'role.guest': 'Khách',
    'role.host.self': 'Host (bạn)',
    'role.guest.self': 'Khách (bạn)',
    'hand.waiting': '✋ chờ duyệt',
    approve: 'Duyệt phát biểu',
    revoke: 'Thu mic',
    'system.raise': 'xin phát biểu',

    connecting: 'Đang kết nối…',
    'conn.timeout': 'Hết thời gian kết nối.',
    'conn.unreachable': 'Không tới được máy chủ: {msg}',
    'conn.lost': 'Mất kết nối — hãy vào lại.',
    'sending.code': 'Đang gửi mã…',
    verifying: 'Đang xác nhận…',
    'creating.room': 'Đang tạo phòng…',
    'invalid.email': 'Email không hợp lệ.',
    'enter.invite': 'Nhập mã mời.',
    'enter.name': 'Nhập tên của bạn.',
    'enter.otp': 'Nhập mã OTP.',
    'err.unreachable': 'Không kết nối được máy chủ.',
    'err.unexpected': 'Vào phòng thất bại (phản hồi bất thường).',
    'system': 'Hệ thống',
    'room.name.default': 'Lớp học / Họp',

    'err.invalid-room-id': 'Tên phòng không hợp lệ.',
    'err.missing-display-name': 'Nhập tên của bạn.',
    'err.invalid-invite': 'Mã mời không hợp lệ hoặc đã hết hạn.',
    'err.unauthorized': 'Phiên đăng nhập không hợp lệ — hãy đăng nhập lại.',
    'err.forbidden': 'Bạn không có quyền vào phòng này.',
    'err.room-not-found': 'Phòng không tồn tại.',
    'err.room-full': 'Phòng đã đầy.',
    'err.not-authorized': 'Bạn chưa được phép phát biểu.',
    'err.internal-error': 'Lỗi máy chủ.',
    'err.fallback': 'Không vào được phòng: {code}',

    'api.email-not-allowed': 'Email này không thuộc domain doanh nghiệp được phép.',
    'api.admin-not-configured': 'Hệ thống chưa được cấu hình — mở /admin để thiết lập.',
    'api.rate-limited': 'Gửi mã quá nhanh — đợi chút rồi thử lại.',
    'api.invalid-code': 'Mã OTP không đúng.',
    'api.expired': 'Mã OTP đã hết hạn — gửi lại mã mới.',
    'api.too-many-attempts': 'Nhập sai quá nhiều lần — gửi lại mã mới.',
    'api.email-send-failed': 'Không gửi được email — kiểm tra cấu hình Resend.',
    'api.invalid-email': 'Email không hợp lệ.',
    'api.fallback': 'Lỗi: {code}',

    'admin.setup.title': 'Thiết lập OpenRoom',
    'admin.setup.tagline': 'Cấu hình lần đầu. Xác định email quản trị và domain doanh nghiệp được phép tạo phòng.',
    'admin.email.label': 'Email quản trị (admin)',
    'admin.email.ph': 'admin@cnsvn.com',
    'admin.domains.label': 'Domain doanh nghiệp',
    'admin.domains.hint': '(phân cách bằng dấu phẩy; * = mọi domain)',
    'admin.domains.ph': 'cnsvn.com, cnsvn.vn',
    'admin.resend.label': 'Resend API key',
    'admin.resend.hint': '(bỏ trống nếu đã set RESEND_API_KEY)',
    'admin.resend.ph': 're_...',
    'admin.from.label': 'From email',
    'admin.from.hint': '(tùy chọn)',
    'admin.from.ph': 'OpenRoom <onboarding@resend.dev>',
    'admin.save': 'Lưu cấu hình',
    'admin.login.title': 'OpenRoom Admin',
    'admin.login.tagline': 'Đăng nhập bằng email quản trị.',
    'admin.login.send': 'Gửi mã OTP',
    'admin.login.verify': 'Xác nhận',
    'admin.dash.logout': 'Đăng xuất',
    'admin.dash.config': 'Cấu hình doanh nghiệp',
    'admin.dash.rooms': 'Phòng học / họp',
    'admin.dash.refresh': '↻ Làm mới',
    'admin.cfg.email': 'Email quản trị',
    'admin.cfg.domains': 'Domain cho phép',
    'admin.cfg.from': 'From email',
    'admin.cfg.resend': 'Resend',
    'admin.cfg.resend.on': '✅ Đã cấu hình',
    'admin.cfg.resend.off': '⚠️ Chưa cấu hình (OTP sẽ không gửi được)',
    'admin.empty': 'Chưa có phòng nào.',
    'admin.copy': 'Copy mã',
    'admin.close': 'Đóng',
    'admin.close.confirm': 'Đóng phòng này? Mọi người sẽ bị ngắt kết nối.',
    'admin.err.missing.email': 'Nhập email quản trị.',
    'admin.err.missing.domains': 'Nhập ít nhất một domain (hoặc * cho mọi domain).',
    'admin.err.saving': 'Đang lưu…',
    'admin.err.unreachable': 'Không kết nối được máy chủ.',
    'admin.err.not.admin': 'Tài khoản này không phải admin.',
    'admin.err.sending': 'Đang gửi mã…',
    'admin.err.verifying': 'Đang xác nhận…',
  },
};

let current: Lang = detect();

function detect(): Lang {
  const saved = localStorage.getItem('openroom:lang');
  if (saved === 'en' || saved === 'vi') return saved;
  const nav = (navigator.language || 'en').toLowerCase();
  return nav.startsWith('vi') ? 'vi' : 'en';
}

export function t(key: string, vars?: Record<string, string>): string {
  let s = MESSAGES[current][key] ?? MESSAGES.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
  return s;
}

export function lang(): Lang {
  return current;
}

function applyStatic(): void {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.getAttribute('data-i18n')!);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    (el as HTMLInputElement).placeholder = t(el.getAttribute('data-i18n-placeholder')!);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.getAttribute('data-i18n-title')!));
  });
  document.querySelectorAll('[data-lang-toggle]').forEach((el) => {
    el.textContent = current === 'en' ? 'Tiếng Việt' : 'English';
    el.setAttribute('title', current === 'en' ? 'Switch to Vietnamese' : 'Chuyển sang tiếng Anh');
  });
}

function setLang(l: Lang): void {
  current = l;
  localStorage.setItem('openroom:lang', l);
  applyStatic();
  document.dispatchEvent(new Event('openroom:lang'));
}

export function initI18n(): void {
  applyStatic();
  document.querySelectorAll('[data-lang-toggle]').forEach((el) => {
    el.addEventListener('click', () => setLang(current === 'en' ? 'vi' : 'en'));
  });
}