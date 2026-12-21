import { EventEmitter } from 'node:events';
import { discardCaptcha, issueCaptcha, verifyCaptcha } from './captcha.js';
import { readProtection, type ProtectionSettings } from './protectionSettings.js';
import { configureLimits, protectionStats } from './protection.js';

export const admissionEvents = new EventEmitter();
const counters = { challenged: 0, verified: 0, failed: 0 };
export function admissionStats() { return { ...protectionStats(), ...counters }; }

let appliedRevision: string | undefined;
let appliedMode: ProtectionSettings['mode'] | undefined;
let notifying = false;

function apply(settings?: ProtectionSettings): void {
  if (settings?.revision === appliedRevision) return;
  appliedRevision = settings?.revision;
  appliedMode = settings?.mode;
  if (settings) {
    const { enabled, burst, roomLimit, retrySeconds } = settings;
    configureLimits({ enabled, burst, roomLimit, retrySeconds });
  }
  // Shield listeners read the published mode, never refresh recursively.
  notifying = true;
  try { admissionEvents.emit('settings'); } finally { notifying = false; }
}

export function refreshAdmission(): void {
  let settings: ProtectionSettings;
  try { settings = readProtection(); } catch (error) {
    apply(undefined);
    throw error;
  }
  apply(settings);
}

// Called before guestRisk. Retry via the shared, bounded settings snapshot;
// requiresCheck and verifyGuest keep admission closed while storage is down.
export function syncAdmission(): void {
  try { refreshAdmission(); } catch { /* unavailable */ }
}

export function verificationMode(): ProtectionSettings['mode'] | undefined {
  if (!notifying) syncAdmission();
  return appliedMode;
}

type Attempt = {
  socket: object; roomId: string; inviteCode: string; host: string; suspicious: boolean;
  id: unknown; token: unknown; force: boolean; current: () => boolean;
};

// Never put proofs, challenge contents, or invitation material in logs or error messages.
// Fast path stays synchronous: do not defer an ordinary join past a room-state change.
export function requiresCheck(suspicious: boolean, force: boolean, id: unknown, token: unknown): boolean {
  const mode = verificationMode();
  return mode === undefined || mode === 'always' || (mode === 'auto' && (force || suspicious)) ||
    id !== undefined || token !== undefined;
}

export async function verifyGuest(attempt: Attempt) {
  const { socket, roomId, inviteCode, host, suspicious, id, token, force } = attempt;
  try {
    const settings = readProtection();
    const mustVerify = settings.mode === 'always' || (settings.mode === 'auto' && (force || suspicious));
    const noAnswer = id === undefined && token === undefined;
    if (!mustVerify && noAnswer) return;
    const context = { roomId, inviteCode, hostname: new URL(`https://${host}`).hostname };
    if (noAnswer) {
      const captcha = await issueCaptcha(socket, context, settings);
      if (!attempt.current() || readProtection().revision !== settings.revision) {
        discardCaptcha(socket);
        return { error: 'captcha-failed' };
      }
      counters.challenged++;
      return { error: 'captcha-required', captcha };
    }
    const ok = await verifyCaptcha(socket, context, settings, id, token);
    if (!ok || !attempt.current() || readProtection().revision !== settings.revision) {
      counters.failed++;
      return { error: 'captcha-failed' };
    }
    counters.verified++;
  } catch {
    counters.failed++;
    return { error: 'captcha-unavailable' };
  }
}
