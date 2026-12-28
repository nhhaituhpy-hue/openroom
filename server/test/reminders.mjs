import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';

const dir = process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'or-reminders-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const { store } = await import('../dist/store.js');
const { runReminders } = await import('../dist/reminderJob.js');
const { REMINDER_LEADS, dueReminders, normalizeReminder, reminderDue, reminderMail } = await import('../dist/reminders.js');

const START = Date.UTC(2027, 2, 1, 9, 0, 0);
const min = (n) => n * 60_000;
const room = (over = {}) => ({
  roomId: 'r1', inviteCode: 'CODE2345', hostEmail: 'host@example.test', name: 'Lớp 10',
  createdAt: START - min(600), scheduledAt: START, reminder: { enabled: true, leadMinutes: 15 }, ...over,
});
let mailbox;
const fakeSmtp = async (to, subject, html) => { mailbox.push({ to, subject, html }); return { ok: true }; };

beforeEach(() => {
  mailbox = [];
  store.data.rooms = {};
  store.data.meetings = {};
  store.data.recordings = {};
  store.data.templates = {};
  delete store.data.reminders;
});

test('RP-32 a reminder is due only inside its window and only for the chosen lead', () => {
  assert.deepEqual(REMINDER_LEADS, [5, 15, 30, 60, 120, 1440]);
  assert.equal(reminderDue(START, 15, START - min(20)), false, 'too early');
  assert.equal(reminderDue(START, 15, START - min(15)), true, 'window opens exactly at start minus lead');
  assert.equal(reminderDue(START, 15, START - min(1)), true);
  assert.equal(reminderDue(START, 15, START), false, 'never after the start');
  assert.equal(reminderDue(START, 15, START + min(5)), false);
  assert.equal(normalizeReminder({ enabled: true, leadMinutes: 15 }).leadMinutes, 15);
  assert.equal(normalizeReminder({ enabled: true, leadMinutes: 7 }), null, 'a lead that is not offered is refused');
  assert.equal(normalizeReminder({ enabled: true, leadMinutes: '15' }).leadMinutes, 15);
  assert.equal(normalizeReminder(null), null);
  assert.equal(normalizeReminder({ enabled: 'yes', leadMinutes: 5 }).enabled, false, 'only literal true opts in');
  const mail = reminderMail('<b>Lớp</b> & bạn', START, 15);
  assert.ok(mail.subject.includes('&lt;b&gt;') && mail.html.includes('&amp;'), 'the room name is escaped');
  assert.ok(!mail.html.includes('<b>'));
  assert.ok(reminderMail('A', START, 120).subject.includes('2 h'));
});

test('RP-32 with a fake SMTP: one mail per start, none twice, reschedule gets its own, cancel sends nothing', async () => {
  store.data.rooms.CODE2345 = room();
  assert.equal(dueReminders(store.data.rooms, START - min(20)).length, 0);
  const early = await runReminders(START - min(20), fakeSmtp);
  assert.deepEqual(early.sent, []);
  assert.equal(mailbox.length, 0);

  const first = await runReminders(START - min(10), fakeSmtp);
  assert.equal(first.sent.length, 1);
  assert.equal(mailbox.length, 1);
  assert.deepEqual(mailbox[0].to, ['host@example.test']);
  assert.equal(mailbox[0].subject, 'Reminder: Lớp 10 starts in 15 min');

  const again = await runReminders(START - min(9), fakeSmtp);
  assert.deepEqual(again.sent, [], 'no duplicate on the next pass');
  assert.equal(mailbox.length, 1);

  // Reschedule one hour later: the old start passes with nothing to send, the new one gets one mail.
  delete store.data.rooms.CODE2345;
  const moved = room({ scheduledAt: START + min(60) });
  store.data.rooms.CODE2345 = room({ scheduledAt: START + min(60), reminderSent: ['r1:' + START + ':15'] });
  const oldStart = await runReminders(START - min(5), fakeSmtp);
  assert.deepEqual(oldStart.sent, [], 'the old time is not reminded again after the move');
  const newStart = await runReminders(START + min(50), fakeSmtp);
  assert.equal(newStart.sent.length, 1, 'the new time gets its own reminder');
  assert.equal(mailbox.length, 2);

  // Back to the first time: that key was already sent, so nothing goes out again.
  store.data.rooms.CODE2345 = room({ reminderSent: [...store.data.rooms.CODE2345.reminderSent] });
  const back = await runReminders(START - min(10), fakeSmtp);
  assert.deepEqual(back.sent, [], 'an old start time is never reminded twice');
  assert.equal(mailbox.length, 2);

  // Cancel: the room record is gone, so nothing can be sent.
  delete store.data.rooms.CODE2345;
  const afterCancel = await runReminders(START + min(50), fakeSmtp);
  assert.deepEqual(afterCancel.sent, []);
  assert.equal(mailbox.length, 2);
  assert.equal(moved.reminderSent, undefined);
});

test('RP-32 opt-in only, no mail configured means no pass, a failing SMTP is retried later', async () => {
  store.data.rooms.CODE2345 = room({ reminder: { enabled: false, leadMinutes: 15 } });
  assert.deepEqual((await runReminders(START - min(10), fakeSmtp)).sent, [], 'off means off');
  store.data.rooms.CODE2345 = room({ scheduledAt: undefined });
  assert.deepEqual((await runReminders(START - min(10), fakeSmtp)).sent, [], 'no schedule, no reminder');
  store.data.rooms.CODE2345 = room({ hostEmail: '' });
  assert.deepEqual((await runReminders(START - min(10), fakeSmtp)).sent, [], 'no address, no reminder');
  store.data.rooms.CODE2345 = room({ inviteRevoked: true });
  assert.deepEqual((await runReminders(START - min(10), fakeSmtp)).sent, [], 'a revoked invite is not reminded');

  store.data.rooms.CODE2345 = room();
  const broken = await runReminders(START - min(10), async () => ({ ok: false, error: 'smtp-down' }));
  assert.deepEqual(broken.sent, []);
  assert.equal(broken.failed.length, 1, 'a failed send is not marked as sent');
  assert.equal(store.data.rooms.CODE2345.reminderSent, undefined);
  const retried = await runReminders(START - min(9), fakeSmtp);
  assert.equal(retried.sent.length, 1, 'so the next pass retries it');
  assert.equal(mailbox.length, 1);

  // Without a configured transport and without an injected sender the job is a no-op.
  const silent = await runReminders(START - min(5));
  assert.deepEqual(silent.sent, []);
});
