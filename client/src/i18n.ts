// Lightweight i18n for the OpenRoom client. English is the default for the
// international audience; Vietnamese is built in and auto-detected. The user
// can switch at any time (persisted in localStorage).

import { icon } from './icons';

export type Lang = 'en' | 'vi';

const MESSAGES: Record<Lang, Record<string, string>> = {
  en: {
    // Join screen
    tagline: 'Self-hosted meeting rooms · Limit by yourself',
    'tab.guest': 'Join with invite code',
    'tab.host': 'Host (Teacher)',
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
    'host.loggedIn': 'Logged in.',
    'host.createRoom': 'Create a new room',
    'room.inviteCode': 'Invite code:',
    'room.inviteUrl': 'Invite link:',
    'room.copy': 'Copy',
    'room.joinNow': 'Join room now',

    // Meeting screen
    'invite.code': 'Invite code:',
    'people.count': 'people',
    'toggle.chat': 'Chat',
    'toggle.people': 'People',
    'listen.banner': 'You’re in listen-only mode. Click “Raise hand” to turn on your mic & camera.',
    'raise.hand': 'Raise hand',
    'raise.waiting': 'Waiting for approval…',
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
    'hand.waiting': 'waiting',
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
    'admin.cfg.resend.on': 'Configured',
    'admin.cfg.resend.off': 'Not configured (OTP email will fail)',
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

    // Setup wizard
    'setup.welcome.title': 'Welcome to OpenRoom',
    'setup.welcome.body': 'A few steps to get your self-hosted meeting rooms running. You can change everything later from the dashboard.',
    'setup.next': 'Continue',
    'setup.back': 'Back',
    'setup.finish': 'Save & finish',
    'setup.step1': 'Welcome',
    'setup.step2': 'Admin',
    'setup.step3': 'Email',
    'setup.step4': 'Done',
    'setup.step2.title': 'Admin account',
    'setup.step2.body': 'This email logs into /admin. Only emails from the business domains below can host (create) rooms.',
    'setup.step3.title': 'Email delivery (Resend)',
    'setup.step3.body': 'OpenRoom sends OTP codes and meeting invitations by email. You can skip this now and configure it later.',
    'setup.guide.title': 'How to get a Resend API key',
    'setup.guide.1': 'Go to resend.com and sign up (Google, GitHub or email).',
    'setup.guide.2': 'Open “API Keys” → “Create API Key”, give it a name, then “Add”.',
    'setup.guide.3': 'Copy the key (it starts with re_) and paste it below.',
    'setup.guide.4': 'Recommended: add your domain under “Domains”, verify the DNS records, then set the From address to noreply@yourdomain.com.',
    'setup.guide.5': 'Free tier: 100 emails/day and 3,000/month — plenty for OTP codes and invitations.',
    'setup.step4.title': 'You’re all set',
    'setup.step4.body': 'Save to finish. Then host a room and share the invite code, or email invitations directly.',
    'setup.resend.later': 'Leave the API key empty to configure Resend later via RESEND_API_KEY.',

    // Invite email
    'invite.send.title': 'Email invitations',
    'invite.send.ph': 'Emails, comma-separated',
    'invite.send.btn': 'Send invites',
    'invite.send.sending': 'Sending…',
    'invite.send.sent': 'Sent {n} invitation(s).',
    'invite.send.failed': 'Could not send — check the Resend configuration.',
    'invite.send.missing': 'Enter at least one email.',

    // Admin dashboard
    'admin.stat.rooms': 'Rooms',
    'admin.stat.live': 'Live rooms',
    'admin.stat.peers': 'Online now',
    'admin.stat.email': 'Email (Resend)',
    'admin.config.edit': 'Edit',
    'admin.config.save': 'Save',
    'admin.config.cancel': 'Cancel',
    'admin.config.saved': 'Saved.',
    'admin.config.failed': 'Save failed.',
    'admin.test.email': 'Send test email',
    'admin.test.sending': 'Sending…',
    'admin.test.sent': 'Test email sent ✓',
    'admin.test.failed': 'Test failed — check Resend.',
    'admin.room.live': '● {n} online',
    'admin.room.empty': 'idle',

    // Analytics, sessions, recordings
    'admin.analytics.title': 'Statistics',
    'admin.analytics.sessions': 'Total sessions',
    'admin.analytics.joins': 'Total joins',
    'admin.analytics.minutes': 'Total minutes',
    'admin.analytics.chart': 'Last {n} days',
    'admin.sessions.title': 'Session history',
    'admin.sessions.empty': 'No sessions yet.',
    'admin.session.when': 'Started',
    'admin.session.duration': 'Duration',
    'admin.session.peak': 'Peak',
    'admin.session.joins': 'Joins',
    'admin.session.min': '{n} min',
    'admin.recordings.title': 'Recordings',
    'admin.recordings.empty': 'No recordings yet.',
    'admin.recording.download': 'Download',
    'admin.recording.delete': 'Delete',
    'admin.recording.room': 'Room',
    'admin.recording.when': 'Uploaded',
    'admin.drive.label': 'Google Drive folder ID',
    'admin.drive.sa.label': 'Service account JSON',
    'admin.drive.hint': '(optional — exports recordings to Drive)',
    'admin.drive.on': 'Drive connected',
    'admin.drive.off': 'Drive not configured',
    'admin.drive.oauth.title': 'Connect Google Drive (recommended)',
    'admin.drive.clientId.label': 'OAuth Client ID',
    'admin.drive.clientSecret.label': 'OAuth Client Secret',
    'admin.drive.connect': 'Connect Google Drive',
    'admin.drive.disconnect': 'Disconnect',
    'admin.drive.missing': 'Enter Client ID and Client Secret first.',
    'admin.drive.on.oauth': 'Connected (Google login)',
    'admin.drive.on.sa': 'Connected (service account)',
    'admin.drive.redirect.note': 'Redirect URI to register:',
    'admin.drive.guide.title': 'How to connect Google Drive (no Google expertise needed)',
    'admin.drive.guide.1': 'Open console.cloud.google.com and sign in with the Google account where recordings should be saved.',
    'admin.drive.guide.2': 'Create a project (name it anything, e.g. “OpenRoom”).',
    'admin.drive.guide.3': 'Search for and enable “Google Drive API”.',
    'admin.drive.guide.4': 'Go to “APIs & Services” → “Credentials” → “Create Credentials” → “OAuth client ID” → choose “Web application”.',
    'admin.drive.guide.5': 'Under “Authorized redirect URIs”, add the redirect URI shown below.',
    'admin.drive.guide.6': 'Copy the Client ID and Client Secret, paste them below, then click “Connect Google Drive” and approve.',

    // Recording controls (host)
    'record.start': '● Record',
    'record.stop': '■ Stop',
    'record.saving': 'Saving recording…',
    'record.saved': 'Recording saved.',
    'record.failed': 'Recording failed.',
  },

  vi: {
    tagline: 'Phòng họp tự host · Giới hạn — do bạn đặt',
    'tab.guest': 'Tham gia bằng mã mời',
    'tab.host': 'Host (Giáo viên)',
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
    'host.loggedIn': 'Đăng nhập thành công.',
    'host.createRoom': 'Tạo phòng học mới',
    'room.inviteCode': 'Mã mời:',
    'room.inviteUrl': 'Link mời:',
    'room.copy': 'Copy',
    'room.joinNow': 'Vào phòng ngay',

    'invite.code': 'Mã mời:',
    'people.count': 'người',
    'toggle.chat': 'Chat',
    'toggle.people': 'Mọi người',
    'listen.banner': 'Bạn đang ở chế độ xem (nghe). Bấm “Xin phát biểu” để bật mic/camera.',
    'raise.hand': 'Xin phát biểu',
    'raise.waiting': 'Đang chờ duyệt…',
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
    'hand.waiting': 'chờ duyệt',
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
    'admin.cfg.resend.on': 'Đã cấu hình',
    'admin.cfg.resend.off': 'Chưa cấu hình (OTP sẽ không gửi được)',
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

    // Setup wizard
    'setup.welcome.title': 'Chào mừng tới OpenRoom',
    'setup.welcome.body': 'Vài bước để đưa phòng họp tự host của bạn vào hoạt động. Có thể chỉnh lại bất cứ lúc nào từ bảng điều khiển.',
    'setup.next': 'Tiếp tục',
    'setup.back': 'Quay lại',
    'setup.finish': 'Lưu & hoàn tất',
    'setup.step1': 'Bắt đầu',
    'setup.step2': 'Quản trị',
    'setup.step3': 'Email',
    'setup.step4': 'Xong',
    'setup.step2.title': 'Tài khoản quản trị',
    'setup.step2.body': 'Email này dùng để đăng nhập /admin. Chỉ email thuộc các domain bên dưới mới được tạo (host) phòng.',
    'setup.step3.title': 'Gửi email (Resend)',
    'setup.step3.body': 'OpenRoom gửi mã OTP và lời mời họp/học qua email. Có thể bỏ qua bước này và cấu hình sau.',
    'setup.guide.title': 'Cách lấy Resend API key',
    'setup.guide.1': 'Mở resend.com và đăng ký (Google, GitHub hoặc email).',
    'setup.guide.2': 'Vào “API Keys” → “Create API Key”, đặt tên rồi “Add”.',
    'setup.guide.3': 'Copy key (bắt đầu bằng re_) và dán vào ô bên dưới.',
    'setup.guide.4': 'Khuyến nghị: thêm domain ở mục “Domains”, xác minh bản ghi DNS, rồi đặt From thành noreply@yourdomain.com.',
    'setup.guide.5': 'Gói miễn phí: 100 email/ngày và 3.000/tháng — đủ cho mã OTP và lời mời.',
    'setup.step4.title': 'Đã sẵn sàng',
    'setup.step4.body': 'Lưu để hoàn tất. Sau đó tạo phòng và chia sẻ mã mời, hoặc gửi lời mời qua email.',
    'setup.resend.later': 'Bỏ trống API key để cấu hình Resend sau qua RESEND_API_KEY.',

    // Invite email
    'invite.send.title': 'Gửi lời mời qua email',
    'invite.send.ph': 'Email, phân cách bằng dấu phẩy',
    'invite.send.btn': 'Gửi lời mời',
    'invite.send.sending': 'Đang gửi…',
    'invite.send.sent': 'Đã gửi {n} lời mời.',
    'invite.send.failed': 'Không gửi được — kiểm tra cấu hình Resend.',
    'invite.send.missing': 'Nhập ít nhất một email.',

    // Admin dashboard
    'admin.stat.rooms': 'Phòng',
    'admin.stat.live': 'Phòng đang họp',
    'admin.stat.peers': 'Đang trực tuyến',
    'admin.stat.email': 'Email (Resend)',
    'admin.config.edit': 'Chỉnh sửa',
    'admin.config.save': 'Lưu',
    'admin.config.cancel': 'Hủy',
    'admin.config.saved': 'Đã lưu.',
    'admin.config.failed': 'Lưu thất bại.',
    'admin.test.email': 'Gửi email thử',
    'admin.test.sending': 'Đang gửi…',
    'admin.test.sent': 'Đã gửi email thử ✓',
    'admin.test.failed': 'Gửi thử thất bại — kiểm tra Resend.',
    'admin.room.live': '● {n} đang họp',
    'admin.room.empty': 'trống',

    // Analytics, sessions, recordings
    'admin.analytics.title': 'Thống kê',
    'admin.analytics.sessions': 'Tổng phiên',
    'admin.analytics.joins': 'Tổng lượt tham gia',
    'admin.analytics.minutes': 'Tổng phút',
    'admin.analytics.chart': '{n} ngày gần đây',
    'admin.sessions.title': 'Lịch sử phiên',
    'admin.sessions.empty': 'Chưa có phiên nào.',
    'admin.session.when': 'Bắt đầu',
    'admin.session.duration': 'Thời lượng',
    'admin.session.peak': 'Cao nhất',
    'admin.session.joins': 'Lượt tham gia',
    'admin.session.min': '{n} phút',
    'admin.recordings.title': 'Bản ghi',
    'admin.recordings.empty': 'Chưa có bản ghi nào.',
    'admin.recording.download': 'Tải xuống',
    'admin.recording.delete': 'Xóa',
    'admin.recording.room': 'Phòng',
    'admin.recording.when': 'Tải lên',
    'admin.drive.label': 'ID thư mục Google Drive',
    'admin.drive.sa.label': 'Service account JSON',
    'admin.drive.hint': '(tùy chọn — xuất bản ghi lên Drive)',
    'admin.drive.on': 'Đã kết nối Drive',
    'admin.drive.off': 'Chưa cấu hình Drive',
    'admin.drive.oauth.title': 'Kết nối Google Drive (khuyến nghị)',
    'admin.drive.clientId.label': 'OAuth Client ID',
    'admin.drive.clientSecret.label': 'OAuth Client Secret',
    'admin.drive.connect': 'Kết nối Google Drive',
    'admin.drive.disconnect': 'Ngắt kết nối',
    'admin.drive.missing': 'Nhập Client ID và Client Secret trước.',
    'admin.drive.on.oauth': 'Đã kết nối (đăng nhập Google)',
    'admin.drive.on.sa': 'Đã kết nối (service account)',
    'admin.drive.redirect.note': 'Redirect URI cần đăng ký:',
    'admin.drive.guide.title': 'Hướng dẫn kết nối Google Drive (không cần rành Google)',
    'admin.drive.guide.1': 'Mở console.cloud.google.com và đăng nhập bằng chính tài khoản Google sẽ lưu bản ghi.',
    'admin.drive.guide.2': 'Tạo một project (đặt tên tùy ý, ví dụ “OpenRoom”).',
    'admin.drive.guide.3': 'Tìm và bật “Google Drive API”.',
    'admin.drive.guide.4': 'Vào “APIs & Services” → “Credentials” → “Create Credentials” → “OAuth client ID” → chọn “Web application”.',
    'admin.drive.guide.5': 'Ở mục “Authorized redirect URIs”, thêm redirect URI hiển thị bên dưới.',
    'admin.drive.guide.6': 'Copy Client ID và Client Secret, dán vào ô bên dưới, rồi bấm “Kết nối Google Drive” và chấp nhận.',

    // Recording controls (host)
    'record.start': '● Ghi hình',
    'record.stop': '■ Dừng',
    'record.saving': 'Đang lưu bản ghi…',
    'record.saved': 'Đã lưu bản ghi.',
    'record.failed': 'Ghi hình thất bại.',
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
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.getAttribute('data-icon')!);
  });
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