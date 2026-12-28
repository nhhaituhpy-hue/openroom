import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REMINDER_LEADS, leadLabel, readReminder } from '../src/reminder-model.ts';

test('RP-32 the reminder dialog offers only the allowed lead times and says where the mail goes', () => {
  assert.deepEqual([...REMINDER_LEADS], [5, 15, 30, 60, 120, 1440]);
  assert.equal(leadLabel(30), '30 min');
  assert.equal(leadLabel(60), '1 h');
  assert.equal(leadLabel(1440), '24 h');
  assert.deepEqual(readReminder({ enabled: true, leadMinutes: 30 }), { enabled: true, leadMinutes: 30 });
  assert.deepEqual(readReminder({ enabled: 'yes', leadMinutes: 15 }), { enabled: false, leadMinutes: 15 });
  assert.equal(readReminder({ enabled: true, leadMinutes: 7 }), null, 'a lead outside the list is refused');
  assert.equal(readReminder(null), null);

  const view = readFileSync(new URL('../src/reminder-view.ts', import.meta.url), 'utf8');
  assert.ok(view.includes('/reminder`') && view.includes("headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' }"));
  assert.ok(view.includes('JSON.stringify({ enabled: enabledEl.checked, leadMinutes: Number(leadEl.value) })'));
  assert.ok(view.includes("t('remind.notScheduled')") && view.includes("t('remind.note', { email: hostEmail || '—' })"));
  assert.ok(view.includes('for (const minutes of REMINDER_LEADS)') && view.includes('leadEl.append(option)'));
  assert.ok(view.includes("closest('[data-reminder]')"));
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['reminder-dialog', 'remind-title', 'remind-note', 'reminder-enabled', 'reminder-lead', 'remind-save', 'remind-status']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('id="reminder-enabled-example"'), 'the checkbox keeps a localized example line');
  const dialogHtml = html.slice(html.indexOf('id="reminder-dialog"'), html.indexOf('</dialog>', html.indexOf('id="reminder-dialog"')));
  assert.ok(!dialogHtml.includes('<option'), 'the lead list is built from REMINDER_LEADS, not typed twice');
  assert.ok(dialogHtml.includes('<select id="reminder-lead"></select>'));
  const admin = readFileSync(new URL('../src/admin.ts', import.meta.url), 'utf8');
  assert.ok(admin.includes('data-reminder="${esc(r.roomId)}"') && admin.includes('initReminders()'));
  assert.ok(admin.includes("typeof r.scheduledAt === 'number' ?"), 'only a scheduled room offers a reminder');
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['remind.button', 'remind.note', 'remind.notScheduled', 'remind.enabledExample'.replace('enabled','enable')]) assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} in both languages`);
});
