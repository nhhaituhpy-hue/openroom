import type { Decision } from './record-guard';

export const guardCopy = {
  en: {
    duration: '2-hour limit. Recording stops in',
    empty: 'No guests left. Recording stops in',
    alone: 'No guests left. ',
    session: 'Sign-in expiring. Recording stops in',
    expiring: 'Sign-in expiring. ',
    login: 'Sign-in expires in',
    blocked: 'Too little time to start recording. Sign-in expires in',
    extend: 'Record another 2 hours',
    stay: 'Keep recording for 10 min',
    stopped: {
      duration: 'Recording stopped at the 2-hour limit.',
      empty: 'Recording stopped after 10 minutes without guests.',
      session: 'Recording stopped to save before sign-in expires.',
    },
  },
  vi: {
    duration: 'Sắp đủ 2 giờ. Dừng ghi sau',
    empty: 'Không còn khách. Dừng ghi sau',
    alone: 'Không còn khách. ',
    session: 'Phiên đăng nhập sắp hết hạn. Dừng ghi sau',
    expiring: 'Phiên đăng nhập sắp hết hạn. ',
    login: 'Phiên đăng nhập hết hạn sau',
    blocked: 'Không đủ thời gian để bắt đầu ghi. Phiên đăng nhập hết hạn sau',
    extend: 'Ghi thêm 2 giờ',
    stay: 'Ghi tiếp 10 phút',
    stopped: {
      duration: 'Đã dừng ghi sau 2 giờ.',
      empty: 'Đã dừng ghi sau 10 phút không có khách.',
      session: 'Đã dừng ghi để lưu trước khi phiên đăng nhập hết hạn.',
    },
  },
};

export function guardMessage(language: keyof typeof guardCopy, state: Decision, blocked = false) {
  const copy = guardCopy[language];
  const { warning, remainingMs, sessionMs } = state;
  const ms = remainingMs ?? sessionMs;
  if (ms === undefined || ms <= 0) return;
  const seconds = Math.ceil(ms / 1000);
  const time = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  const prefix = (sessionMs !== undefined && warning !== 'session' ? copy.expiring : '')
    + (state.empty && warning !== 'empty' ? copy.alone : '');
  return {
    label: warning ? prefix + copy[warning] : blocked ? copy.blocked : copy.login,
    time,
    action: warning === 'duration' ? copy.extend : warning === 'empty' ? copy.stay : undefined,
  };
}
