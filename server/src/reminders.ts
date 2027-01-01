// RP-32: e-mail reminders for a scheduled room. Opt-in per room with a lead
// time; a reminder is due only inside its window, is sent once per
// (room, start, lead) and never after the start. Rescheduling changes the
// start, so the new time gets its own reminder and the old one is never resent.
import type { RoomRecord } from './store.js';

export const REMINDER_LEADS = [5, 15, 30, 60, 120, 1440] as const;

export interface ReminderSetting {
  enabled: boolean;
  leadMinutes: number;
}

export function normalizeReminder(input: unknown): ReminderSetting | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const leadMinutes = Number(raw.leadMinutes);
  if (!(REMINDER_LEADS as readonly number[]).includes(leadMinutes)) return null;
  return { enabled: raw.enabled === true, leadMinutes };
}

export function reminderKey(roomId: string, scheduledAt: number, leadMinutes: number): string {
  return `${roomId}:${scheduledAt}:${leadMinutes}`;
}

// Inside the window only: [start - lead, start).
export function reminderDue(scheduledAt: number, leadMinutes: number, now: number): boolean {
  return now >= scheduledAt - leadMinutes * 60_000 && now < scheduledAt;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function reminderMail(roomName: string, scheduledAt: number, leadMinutes: number): { subject: string; html: string } {
  const start = new Date(scheduledAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const lead = leadMinutes >= 60 && leadMinutes % 60 === 0 ? `${leadMinutes / 60} h` : `${leadMinutes} min`;
  const name = esc(roomName.trim().slice(0, 120) || 'OpenRoom');
  return {
    subject: `Reminder: ${name} starts in ${lead}`,
    html: `<p>Your OpenRoom meeting <strong>${name}</strong> starts at ${start}, in about ${lead}.</p>`,
  };
}

export interface DueReminder {
  room: RoomRecord;
  key: string;
}

export function dueReminders(rooms: Record<string, RoomRecord>, now: number): DueReminder[] {
  const due: DueReminder[] = [];
  for (const room of Object.values(rooms)) {
    const reminder = room?.reminder;
    if (!reminder?.enabled || typeof room.scheduledAt !== 'number' || room.inviteRevoked) continue;
    if (!room.hostEmail) continue;
    if (!reminderDue(room.scheduledAt, reminder.leadMinutes, now)) continue;
    const key = reminderKey(room.roomId, room.scheduledAt, reminder.leadMinutes);
    if (room.reminderSent?.includes(key)) continue;
    due.push({ room, key });
  }
  return due;
}
