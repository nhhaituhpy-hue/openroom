import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');

test('one owner form without email setup dependencies, a separate opt-out and password login', () => {
  assert.match(html, /id="owner-form"/);
  for (const field of ['setup-name', 'setup-email', 'setup-password', 'owner-skip', 'login-password', 'owner-enroll']) {
    assert.ok(html.includes(`id="${field}"`), field);
  }
  assert.ok(!html.includes('setup-domains') && !html.includes('setup-from'));
  assert.match(i18n, /Bỏ qua, cấu hình sau/);
  assert.match(i18n, /Skip, set up later/);
});

test('administrator account terminology differs from the meeting host role', () => {
  const mail = readFileSync(new URL('../src/mail-messages.ts', import.meta.url), 'utf8');
  assert.ok(i18n.includes('Tạo tài khoản quản trị'));
  assert.ok(i18n.includes('Đăng nhập quản trị'));
  assert.ok(i18n.includes('Administrator account'));
  assert.ok(!/tài khoản chủ|chủ hệ thống|chủ máy chủ|owner account|owner sign-in/i.test(i18n + mail));
});

test('first run warns who receives administrator access before submission in both languages', () => {
  const form = html.split('id="owner-form"')[1].split('</form>')[0];
  assert.ok(form.includes('owner.intro') && form.indexOf('owner.intro') < form.indexOf('setup-submit'));
  assert.ok(i18n.includes('Người hoàn tất bước này đầu tiên sẽ trở thành quản trị viên.'));
  assert.ok(i18n.includes('The first person to finish this step becomes the administrator.'));
});

test('empty domain settings explain who keeps access in the dashboard and editor in both languages', () => {
  const admin = readFileSync(new URL('../src/admin.ts', import.meta.url), 'utf8');
  const summary = admin.match(/cfg\.allowedDomains[^\n]+?\|\| t\('([^']+)'\)/)[1];
  assert.ok(html.includes('data-i18n="owner.domains"'));
  for (const key of [summary, 'owner.domains']) {
    const lines = i18n.split('\n').filter(line => line.includes(`'${key}':`));
    assert.equal(lines.length, 2);
    assert.match(lines[0], /administrator and active department accounts/i);
    assert.match(lines[1], /quản trị viên và (?:các )?tài khoản bộ phận đang hoạt động/i);
  }
});
