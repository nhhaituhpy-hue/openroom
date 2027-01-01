// RP-58: one optional webhook for n8n, sent when a meeting ends. The
// destination is set by the administrator (https, or http only on a private or
// loopback address), carries no credentials, and the payload holds no guest
// data, invite code, room name or secret — only opaque ids, times and counts.
// Every delivery carries an event id so the receiver can drop duplicates, and
// the webhook can be switched off at any time.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { config } from './config.js';

export const EVENT_TYPE = 'meeting.ended';
export const MAX_DELIVERIES = 20;
const TIMEOUT_MS = 5000;

export interface WebhookSettings { enabled: boolean; url: string; revision: string; updatedAt: number | null }
export interface Delivery { at: number; eventId: string; ok: boolean; status: number | null; error: string | null; test: boolean }
export interface MeetingSummary {
  meetingId: string; startedAt: string; endedAt: string; durationSeconds: number; peakParticipants: number; joins: number;
}

interface Stored { enabled?: boolean; url?: string; revision?: string; updatedAt?: number; deliveries?: Delivery[] }

const file = () => path.join(config.dataDir, 'webhook.json');
function readStored(): Stored {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as Stored;
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}
function writeStored(value: Stored): void {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, file());
}

export function readWebhook(): WebhookSettings & { deliveries: Delivery[] } {
  const stored = readStored();
  return {
    enabled: stored.enabled === true && typeof stored.url === 'string' && !!stored.url,
    url: typeof stored.url === 'string' ? stored.url : '',
    revision: typeof stored.revision === 'string' ? stored.revision : 'initial',
    updatedAt: typeof stored.updatedAt === 'number' ? stored.updatedAt : null,
    deliveries: Array.isArray(stored.deliveries) ? stored.deliveries.slice(0, MAX_DELIVERIES) : [],
  };
}

function privateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    if (a === 127 || a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }
  const lower = address.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd');
}
/** Addresses that must never be called, whatever the hostname resolves to. */
function forbiddenAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    if (a === 0 || a >= 224) return true;
    if (a === 169 && b === 254) return true; // link-local, cloud metadata
    if (address === '100.100.100.200') return true;
    return false;
  }
  const lower = address.toLowerCase();
  return lower === '::' || lower.startsWith('fe80') || lower.startsWith('ff');
}

/** Structural check only; DNS is checked again right before sending. */
export function validateWebhookUrl(value: unknown): { ok: true; url: string } | { ok: false; error: 'invalid-url' | 'blocked-host' } {
  if (typeof value !== 'string' || !value || value.length > 500) return { ok: false, error: 'invalid-url' };
  let url: URL;
  try { url = new URL(value); } catch { return { ok: false, error: 'invalid-url' }; }
  if (url.username || url.password) return { ok: false, error: 'invalid-url' };
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'invalid-url' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol === 'http:') {
    const literal = isIP(host) ? host : null;
    const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (!local && !(literal && privateAddress(literal))) return { ok: false, error: 'blocked-host' };
  }
  if (isIP(host) && forbiddenAddress(host)) return { ok: false, error: 'blocked-host' };
  if (['metadata', 'metadata.google.internal', 'metadata.goog'].includes(host.toLowerCase())) return { ok: false, error: 'blocked-host' };
  return { ok: true, url: url.toString() };
}

async function destinationAllowed(url: string): Promise<boolean> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return !forbiddenAddress(host);
  try {
    const addresses = await lookup(host, { all: true });
    return addresses.length > 0 && addresses.every((a) => !forbiddenAddress(a.address));
  } catch { return false; }
}

export function saveWebhook(input: unknown, now = Date.now()): { ok: true; settings: WebhookSettings } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'invalid' };
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).every((k) => ['enabled', 'url', 'revision'].includes(k))) return { ok: false, error: 'invalid' };
  if (typeof body.enabled !== 'boolean' || typeof body.revision !== 'string') return { ok: false, error: 'invalid' };
  const stored = readStored();
  if (body.revision !== readWebhook().revision) return { ok: false, error: 'stale' };
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (url === '') {
    if (body.enabled) return { ok: false, error: 'invalid-url' };
    writeStored({ ...stored, enabled: false, url: '', revision: randomUUID(), updatedAt: now });
  } else {
    const checked = validateWebhookUrl(url);
    if (!checked.ok) return { ok: false, error: checked.error };
    writeStored({ ...stored, enabled: body.enabled, url: checked.url, revision: randomUUID(), updatedAt: now });
  }
  const { deliveries: _deliveries, ...settings } = readWebhook();
  return { ok: true, settings };
}

export interface EventResult { ok: boolean; eventId: string; status: number | null; error: string | null }

function record(eventId: string, ok: boolean, status: number | null, error: string | null, test: boolean): void {
  const stored = readStored();
  const deliveries: Delivery[] = [{ at: Date.now(), eventId, ok, status, error, test }, ...(stored.deliveries ?? [])].slice(0, MAX_DELIVERIES);
  try { writeStored({ ...stored, deliveries }); } catch { /* the event was still sent */ }
}

/** POST one meeting.ended event. Used by the meeting hook and by the test button. */
export async function sendEvent(meeting: MeetingSummary, options: { test?: boolean; force?: boolean } = {}): Promise<EventResult> {
  const settings = readWebhook();
  const eventId = `evt_${options.test ? 'test_' : ''}${randomUUID()}`;
  if (!settings.url) return { ok: false, eventId, status: null, error: 'no-url' };
  if (!settings.enabled && !options.force) return { ok: false, eventId, status: null, error: 'disabled' };
  if (!(await destinationAllowed(settings.url))) {
    record(eventId, false, null, 'blocked-host', !!options.test);
    return { ok: false, eventId, status: null, error: 'blocked-host' };
  }
  const payload = {
    id: eventId, type: EVENT_TYPE, version: 1, sentAt: new Date().toISOString(), test: !!options.test, meeting,
  };
  try {
    const response = await fetch(settings.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'user-agent': 'OpenRoom-Webhook/1',
        'x-openroom-event': EVENT_TYPE,
        'x-openroom-event-id': eventId,
      },
      body: JSON.stringify(payload),
    });
    record(eventId, response.ok, response.status, response.ok ? null : `http-${response.status}`, !!options.test);
    return { ok: response.ok, eventId, status: response.status, error: response.ok ? null : `http-${response.status}` };
  } catch (err) {
    const error = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network';
    record(eventId, false, null, error, !!options.test);
    return { ok: false, eventId, status: null, error };
  }
}

/** Called when a meeting closes. Never blocks the caller; only fires once, when
 *  the meeting actually transitions to closed, and only when enabled. */
export function notifyMeetingEnded(meeting: {
  roomId: string; createdAt: number; closedAt: number | null; peakPeers: number; joins: number;
}): void {
  const settings = readWebhook();
  if (!settings.enabled || !settings.url || meeting.closedAt === null) return;
  const summary: MeetingSummary = {
    meetingId: meeting.roomId,
    startedAt: new Date(meeting.createdAt).toISOString(),
    endedAt: new Date(meeting.closedAt).toISOString(),
    durationSeconds: Math.max(0, Math.round((meeting.closedAt - meeting.createdAt) / 1000)),
    peakParticipants: Math.max(0, meeting.peakPeers),
    joins: Math.max(0, meeting.joins),
  };
  void sendEvent(summary).catch(() => { /* recorded in deliveries when possible */ });
}
