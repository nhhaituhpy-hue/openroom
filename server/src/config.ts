import { iceConfig } from './turn.js';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as mediasoup from 'mediasoup';

function num(v: string | undefined, def: number): number {
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : def;
}

function bool(v: string | undefined, def: boolean): boolean {
  return v === undefined ? def : v === 'true' || v === '1';
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
  if (value === undefined || value === '') return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`Invalid ${name}="${value}"; expected one of: ${allowed.join(', ')}`);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function parseSummaryGatewayUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`Invalid SUMMARY_GW_URL="${value}"; must be a valid https:// URL (or http:// on loopback)`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Invalid SUMMARY_GW_URL; credentials, query strings, and fragments are not allowed');
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    throw new Error('Invalid SUMMARY_GW_URL; only https:// (or http:// on loopback) is allowed');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function parseHeaderName(raw: string | undefined, fallback: string): string {
  const value = (raw ?? '').trim();
  if (!value) return fallback;
  if (!/^[a-z0-9-]+$/i.test(value)) {
    throw new Error(`Invalid header name "${value}"; use letters, digits, or hyphens`);
  }
  return value.toLowerCase();
}

export type ForwardPolicy = 'active-speakers' | 'all';
export type WorkerScheduler = 'round-robin' | 'least-load';
export type AudioPolicy = 'fixed' | 'adaptive';

export const config = {
  // --- Signaling / HTTP ------------------------------------------------
  host: process.env.HOST || '0.0.0.0',
  port: num(process.env.PORT, 3000),
  // Public IP or hostname advertised in WebRTC ICE candidates. Set this to
  // your server's public IP when the machine sits behind NAT (the common case).
  announcedIp: process.env.ANNOUNCED_IP || undefined,

  // --- mediasoup --------------------------------------------------------
  numWorkers: num(process.env.MEDIA_WORKERS, os.cpus().length),
  rtcMinPort: num(process.env.RTC_MIN_PORT, 40000),
  rtcMaxPort: num(process.env.RTC_MAX_PORT, 49999),
  mediaLogLevel: process.env.MEDIA_LOG_LEVEL || 'warn',
  workerScheduler: oneOf<WorkerScheduler>(
    process.env.WORKER_SCHEDULER,
    ['round-robin', 'least-load'],
    'round-robin',
    'WORKER_SCHEDULER',
  ),

  // --- Capacity / behaviour ---------------------------------------------
  maxPeersPerRoom: num(process.env.MAX_PEERS_PER_ROOM, 500),
  // 'active-speakers' forwards only the loudest N speakers (scales to 500);
  // 'all' forwards everyone to everyone (mesh-like, small rooms only).
  forwardPolicy: (process.env.FORWARD_POLICY || 'active-speakers') as ForwardPolicy,
  activeSpeakerVideoCount: num(process.env.ACTIVE_SPEAKER_VIDEO_COUNT, 6),
  activeSpeakerAudioCount: num(process.env.ACTIVE_SPEAKER_AUDIO_COUNT, 3),
  audioPolicy: oneOf<AudioPolicy>(process.env.AUDIO_POLICY, ['fixed', 'adaptive'], 'fixed', 'AUDIO_POLICY'),
  audioLevelThreshold: num(process.env.AUDIO_LEVEL_THRESHOLD, -50), // dBvo
  speakerHoldMs: num(process.env.SPEAKER_HOLD_MS, 1500),

  // Optional shared password for every room (empty = open rooms).
  roomPassword: process.env.ROOM_PASSWORD || '',

  maxDisplayNameLength: 60,
  maxChatLength: 1000,

  // --- Auth / admin ------------------------------------------------------
  // Directory holding admin preferences and room records.
  dataDir: process.env.DATA_DIR || path.join(process.cwd(), 'data'),
  // Where meeting recordings are stored (dataDir/recordings by default).
  recordingsDir: process.env.RECORDINGS_DIR || path.join(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'recordings'),
  // Optional external key; required to keep reading an existing mail.vault.
  mailVaultKey: process.env.MAIL_VAULT_KEY || '',
  resendApiKey: process.env.RESEND_API_KEY || '',
  driveClientId: process.env.DRIVE_CLIENT_ID || '',
  driveClientSecret: process.env.DRIVE_CLIENT_SECRET || '',
  driveVaultKey: process.env.DRIVE_VAULT_KEY || '',
  driveServiceAccount: process.env.DRIVE_SERVICE_ACCOUNT || '',
  // Own SMTP server for OTP/invite mail. When SMTP_HOST is set it takes
  // precedence over Resend, so no third-party mail API is involved.
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: num(process.env.SMTP_PORT, 587),
  smtpSecure: bool(process.env.SMTP_SECURE, false), // implicit TLS, usually port 465
  smtpStartTls: bool(process.env.SMTP_STARTTLS, true), // upgrade plain connection, usually port 587
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpHelo: process.env.SMTP_HELO || '',
  ...iceConfig(process.env),
  // "From" address for OTP emails. Resend's free tier allows sending from
  // onboarding@resend.dev until you verify your own domain.
  fromEmail: process.env.FROM_EMAIL || 'OpenRoom <onboarding@resend.dev>',
  sessionTtlMs: Math.max(1, Math.floor(num(process.env.SESSION_TTL_HOURS, 12) * 3600)) * 1000,
  otpTtlMs: num(process.env.OTP_TTL_MINUTES, 5) * 60_000,
  otpMaxAttempts: num(process.env.OTP_MAX_ATTEMPTS, 5),
  otpRateLimitMs: num(process.env.OTP_RATE_LIMIT_SECONDS, 30) * 1000,
  // Return debugCode only for explicit local demos and CI. Never log codes.
  logOtp: bool(process.env.LOG_OTP, false),
  inviteCodeLength: num(process.env.INVITE_CODE_LENGTH, 8),
  // --- Live transcript summary API gateway ------------------------------
  summaryGwUrl: parseSummaryGatewayUrl(process.env.SUMMARY_GW_URL),
  summaryGwAuthHeader: parseHeaderName(process.env.SUMMARY_GW_AUTH_HEADER, 'authorization'),
};

// WebRTC codecs. VP8 is listed first so 3-layer webcam simulcast runs with
// broad browser compatibility and lower software-encode CPU; VP9 and H264
// remain available for negotiation.
export const mediaCodecs: mediasoup.types.RouterRtpCodecCapability[] = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
  {
    kind: 'video',
    mimeType: 'video/VP8',
    clockRate: 90000,
    parameters: { 'x-google-start-bitrate': 1000 },
  },
  {
    kind: 'video',
    mimeType: 'video/VP9',
    clockRate: 90000,
    parameters: { 'x-google-start-bitrate': 1000 },
  },
  {
    kind: 'video',
    mimeType: 'video/H264',
    clockRate: 90000,
    parameters: {
      'packetization-mode': 1,
      'profile-level-id': '42e01f',
      'level-asymmetry-allowed': 1,
    },
  },
  {
    kind: 'video',
    mimeType: 'video/H264',
    clockRate: 90000,
    parameters: {
      'packetization-mode': 1,
      'profile-level-id': '4d0032',
      'level-asymmetry-allowed': 1,
    },
  },
];