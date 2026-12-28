// RP-32: an opt-in e-mail reminder for one scheduled room. Pure — no DOM.
export const REMINDER_LEADS = [5, 15, 30, 60, 120, 1440] as const;

export interface ReminderSetting { enabled: boolean; leadMinutes: number }

export function readReminder(value: unknown): ReminderSetting | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const lead = Number(v.leadMinutes);
  if (!(REMINDER_LEADS as readonly number[]).includes(lead)) return null;
  return { enabled: v.enabled === true, leadMinutes: lead };
}

/** The label for a lead time: minutes under an hour, hours on the hour, otherwise minutes. */
export function leadLabel(minutes: number): string {
  return minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}
