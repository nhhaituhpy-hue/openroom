// RP-32: one pass of the reminder job. The sender is injectable so the tests
// can use a fake SMTP; without a configured mail transport the pass does
// nothing at all.
import { store } from './store.js';
import { currentMail, deliverMail } from './mailTransport.js';
import { dueReminders, reminderMail } from './reminders.js';

export type ReminderSender = (to: string[], subject: string, html: string) => Promise<{ ok: boolean; error?: string }>;

export async function runReminders(now = Date.now(), send?: ReminderSender): Promise<{ sent: string[]; failed: string[] }> {
  const sent: string[] = [];
  const failed: string[] = [];
  if (!send && currentMail().provider === 'none') return { sent, failed };
  const sender: ReminderSender = send ?? ((to, subject, html) => deliverMail(currentMail(), to, subject, html));
  for (const { room, key } of dueReminders(store.data.rooms, now)) {
    const mail = reminderMail(room.name, room.scheduledAt!, room.reminder!.leadMinutes);
    let result: { ok: boolean };
    try { result = await sender([room.hostEmail], mail.subject, mail.html); } catch { result = { ok: false }; }
    if (!result.ok) { failed.push(key); continue; }
    const list = (room.reminderSent ??= []);
    list.push(key);
    if (list.length > 20) list.shift();
    store.save();
    sent.push(key);
  }
  return { sent, failed };
}
