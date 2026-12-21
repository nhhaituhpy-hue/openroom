import type { Field } from './protection-model';

const en = {
  title: 'Guest protection', edit: 'Settings', save: 'Save protection settings', refresh: 'Refresh counters',
  since: 'All rooms since the last server restart', handshakes: 'Handshakes', suspicious: 'Suspicious',
  blocked: 'Blocked', challenged: 'Challenged', verified: 'Verified', failed: 'Failed',
  on: 'Rate limits on', off: 'Rate limits off', captcha: 'CAPTCHA',
  limits: 'Guest attempts per room', enabled: 'Limit repeated attempts based on behavior',
  enabledExample: 'Example: Keep this on to slow repeated attempts. Basic caps remain in place even when off.',
  burst: 'Burst threshold · 10 seconds', burstExample: 'Example: 20 attempts trigger automatic checks.',
  roomLimit: 'Room limit · 1 minute', roomLimitExample: 'Example: 120 attempts per minute.',
  retrySeconds: 'Initial wait · seconds', retrySecondsExample: 'Example: Wait 2 seconds before retrying.',
  independent: 'CAPTCHA works independently of rate limits. Hosts can also protect an individual room. These controls cannot stop every DDoS attack.',
  mode: 'When to check guests', auto: 'Automatic', always: 'Always', disabled: 'Off',
  modeExample: 'Example: Automatic checks guests when attempts reach the burst threshold.',
  provider: 'Challenge provider', providerExample: 'Example: ALTCHA runs locally on this server.',
  disclosure: 'Cloudflare Turnstile is optional. When guests are challenged, their browsers contact Cloudflare, which receives their IP address and browser data.',
  siteKey: 'Turnstile site key', siteKeyExample: 'Example: 0x4A…site (public key).',
  secret: 'Turnstile secret key', secretExample: 'Example: 0x4A…secret (private key).',
  stored: 'A secret is saved. Leave the field blank to keep it.', missing: 'Enter the matching secret key to use Turnstile.',
  clearSecret: 'Delete the saved Turnstile secret on save',
  clearSecretExample: 'Example: Check this after switching to ALTCHA if you no longer need Turnstile.',
  burstError: 'Enter a whole number from 3 to 200.', roomLimitError: 'Enter a whole number from 10 to 2,000.',
  belowBurstError: 'The minute limit must be at least the burst threshold.',
  retrySecondsError: 'Enter a whole number from 1 to 60.', enabledError: 'Choose whether to limit repeated attempts.',
  modeError: 'Choose Off, Automatic or Always.', providerError: 'Choose ALTCHA or Turnstile.',
  siteKeyError: 'Enter 20–30 characters: A–Z, a–z, 0–9, _ or -.',
  secretError: 'Enter 32–128 characters: A–Z, a–z, 0–9, _ or -.',
  clearSecretError: 'Switch to ALTCHA before deleting the secret.',
  stale: 'Settings changed elsewhere. Reload the latest settings before editing again.',
  reload: 'Discard edits and reload', invalid: 'Check the protection settings and try again.',
  storage: 'The server could not access protection settings. Try again.',
  unconfirmed: 'Save not confirmed. Reload and check the settings before retrying.',
  loading: 'Loading protection…', saving: 'Saving…', saved: 'Protection settings saved.',
  unavailable: 'Could not load protection. Try refreshing the counters.', updated: 'Counters refreshed.',
};
export type Message = keyof typeof en;
const vi: Record<Message, string> = {
  title: 'Bảo vệ khi khách vào phòng', edit: 'Cài đặt', save: 'Lưu cài đặt bảo vệ', refresh: 'Cập nhật số liệu',
  since: 'Tất cả các phòng kể từ lần khởi động lại máy chủ gần nhất', handshakes: 'Lượt bắt tay', suspicious: 'Đáng ngờ',
  blocked: 'Đã chặn', challenged: 'Cần xác minh', verified: 'Đã xác minh', failed: 'Thất bại',
  on: 'Đang giới hạn', off: 'Đã tắt giới hạn', captcha: 'CAPTCHA',
  limits: 'Lượt thử vào từng phòng', enabled: 'Giới hạn lượt thử lặp lại theo hành vi',
  enabledExample: 'Ví dụ: Bật để làm chậm các lượt thử liên tiếp. Khi tắt, các giới hạn cơ bản vẫn áp dụng.',
  burst: 'Ngưỡng tăng đột biến · 10 giây', burstExample: 'Ví dụ: 20 lượt thử sẽ kích hoạt xác minh tự động.',
  roomLimit: 'Giới hạn mỗi phòng · 1 phút', roomLimitExample: 'Ví dụ: 120 lượt thử mỗi phút.',
  retrySeconds: 'Thời gian chờ ban đầu · giây', retrySecondsExample: 'Ví dụ: Chờ 2 giây trước khi thử lại.',
  independent: 'CAPTCHA hoạt động độc lập với giới hạn lượt thử. Chủ phòng cũng có thể bật bảo vệ cho từng phòng. Các biện pháp này không thể ngăn mọi cuộc tấn công DDoS.',
  mode: 'Khi nào cần xác minh khách', auto: 'Tự động', always: 'Luôn luôn', disabled: 'Tắt',
  modeExample: 'Ví dụ: Chế độ tự động yêu cầu xác minh khi số lượt thử đạt ngưỡng tăng đột biến.',
  provider: 'Dịch vụ xác minh', providerExample: 'Ví dụ: ALTCHA chạy ngay trên máy chủ này.',
  disclosure: 'Cloudflare Turnstile là tùy chọn. Khi cần xác minh, trình duyệt của khách kết nối với Cloudflare và gửi địa chỉ IP cùng thông tin trình duyệt.',
  siteKey: 'Khóa trang Turnstile', siteKeyExample: 'Ví dụ: 0x4A…site (khóa công khai).',
  secret: 'Khóa bí mật Turnstile', secretExample: 'Ví dụ: 0x4A…secret (khóa riêng).',
  stored: 'Đã lưu khóa bí mật. Để trống nếu muốn giữ khóa cũ.', missing: 'Nhập khóa bí mật tương ứng để dùng Turnstile.',
  clearSecret: 'Xóa khóa bí mật Turnstile khi lưu',
  clearSecretExample: 'Ví dụ: Chọn sau khi chuyển sang ALTCHA nếu không còn dùng Turnstile.',
  burstError: 'Nhập số nguyên từ 3 đến 200.', roomLimitError: 'Nhập số nguyên từ 10 đến 2.000.',
  belowBurstError: 'Giới hạn mỗi phút không được thấp hơn ngưỡng tăng đột biến.',
  retrySecondsError: 'Nhập số nguyên từ 1 đến 60.', enabledError: 'Chọn bật hoặc tắt giới hạn lượt thử.',
  modeError: 'Chọn Tắt, Tự động hoặc Luôn luôn.', providerError: 'Chọn ALTCHA hoặc Turnstile.',
  siteKeyError: 'Nhập 20–30 ký tự gồm A–Z, a–z, 0–9, _ hoặc -.',
  secretError: 'Nhập 32–128 ký tự gồm A–Z, a–z, 0–9, _ hoặc -.',
  clearSecretError: 'Chuyển sang ALTCHA trước khi xóa khóa bí mật.',
  stale: 'Cài đặt đã thay đổi ở nơi khác. Hãy tải lại cài đặt mới nhất trước khi chỉnh sửa tiếp.',
  reload: 'Bỏ thay đổi và tải lại', invalid: 'Kiểm tra lại cài đặt bảo vệ rồi thử lại.',
  storage: 'Máy chủ không truy cập được cài đặt bảo vệ. Hãy thử lại.',
  unconfirmed: 'Chưa xác nhận được kết quả lưu. Hãy tải lại và kiểm tra trước khi thử lại.',
  loading: 'Đang tải cài đặt bảo vệ…', saving: 'Đang lưu…', saved: 'Đã lưu cài đặt bảo vệ.',
  unavailable: 'Không tải được cài đặt bảo vệ. Hãy thử cập nhật số liệu.', updated: 'Đã cập nhật số liệu.',
};
export const messages = { en, vi };
// Only static markup goes through this template. API values use textContent or input properties.
function field(name: Field, attrs: string, options = '') {
  const id = `protection-${name}`;
  const checkbox = attrs === 'type="checkbox"';
  const tag = options ? 'select' : 'input';
  const label = `<label for="${id}" data-protection="${name}"></label>`;
  return `<div id="${id}-field" class="${checkbox ? 'protection-check' : 'protection-field'}">
    ${checkbox ? '' : label}
    <${tag} id="${id}" name="${name}" ${attrs} aria-invalid="false" aria-describedby="${id}-example" data-error="${id}-error">${options}
    <small id="${id}-example" class="field-example" data-protection="${name}Example"></small>
    ${checkbox ? label : ''}
    <span id="${id}-error" class="field-error"></span>
  </div>`;
}

const identifier = 'autocorrect="off" autocapitalize="none" spellcheck="false"';
const number = 'type="number" inputmode="numeric" required step="1"';
export const template = `
  <div class="section-head">
    <div>
      <h2 id="protection-title" data-protection="title"></h2>
      <p data-protection="since"></p>
    </div>
    <button type="button" class="ghost" id="protection-refresh">
      <span class="ico" data-icon="refresh-cw"></span><span data-protection="refresh"></span>
    </button>
  </div>
  <dl id="protection-counters" hidden>
    ${['handshakes', 'suspicious', 'blocked', 'challenged', 'verified', 'failed'].map(key =>
      `<div><dt data-protection="${key}"></dt><dd id="protection-${key}"></dd></div>`).join('')}
  </dl>
  <p id="protection-activity" role="status"></p>
  <details id="protection-editor" hidden>
    <summary><span data-protection="edit"></span><span id="protection-summary"></span></summary>
    <form id="protection-form" method="post" aria-labelledby="protection-title" novalidate autocomplete="off">
      <fieldset id="protection-limits">
        <legend data-protection="limits"></legend>
        ${field('enabled', 'type="checkbox"')}
        <div class="protection-grid">
          ${field('burst', `${number} min="3" max="200"`)}
          ${field('roomLimit', `${number} min="10" max="2000"`)}
          ${field('retrySeconds', `${number} min="1" max="60"`)}
        </div>
      </fieldset>
      <fieldset id="protection-captcha">
        <legend data-protection="captcha"></legend>
        <p data-protection="independent"></p>
        <div class="protection-grid">
          ${field('mode', 'required', `<option value="off" data-protection="disabled"></option>
            <option value="auto" data-protection="auto"></option><option value="always" data-protection="always"></option></select>`)}
          ${field('provider', 'required', `<option value="altcha">ALTCHA</option>
            <option value="turnstile">Cloudflare Turnstile</option></select>`)}
        </div>
        <div id="protection-turnstile" hidden>
          <p data-protection="disclosure"></p>
          <div class="protection-grid">
            ${field('siteKey', `type="text" ${identifier} autocomplete="off"`)}
            ${field('secret', `type="password" ${identifier} autocomplete="new-password"`)}
          </div>
          <p id="protection-key-status"></p>
        </div>
        ${field('clearSecret', 'type="checkbox"')}
      </fieldset>
      <p id="protection-status" role="status"></p>
      <div class="protection-actions">
        <button type="submit" class="primary" id="protection-save">
          <span class="ico" data-icon="check"></span><span data-protection="save"></span>
        </button>
        <button type="button" class="ghost" id="protection-reload" data-protection="reload" hidden></button>
      </div>
    </form>
  </details>`;
