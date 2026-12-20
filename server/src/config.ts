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

export type ForwardPolicy = 'active-speakers' | 'all';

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

  // --- Capacity / behaviour ---------------------------------------------
  maxPeersPerRoom: num(process.env.MAX_PEERS_PER_ROOM, 500),
  // 'active-speakers' forwards only the loudest N speakers (scales to 500);
  // 'all' forwards everyone to everyone (mesh-like, small rooms only).
  forwardPolicy: (process.env.FORWARD_POLICY || 'active-speakers') as ForwardPolicy,
  activeSpeakerVideoCount: num(process.env.ACTIVE_SPEAKER_VIDEO_COUNT, 6),
  activeSpeakerAudioCount: num(process.env.ACTIVE_SPEAKER_AUDIO_COUNT, 3),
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
  // Provider credentials come only from the server environment.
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
  // Optional self-hosted STUN/TURN (e.g. coturn). Empty by default: browsers
  // then talk straight to this SFU and no third party sees participant IPs
  // or session metadata. Only point these at servers you operate; a public
  // STUN/TURN operator learns participant IPs and connection timing.
  // Comma-separated URLs, e.g. turn:turn.example.org:3478?transport=udp
  iceServers: (() => {
    const urls = (process.env.TURN_URLS || process.env.STUN_URLS || '')
      .split(',').map((u: string) => u.trim()).filter(Boolean);
    if (!urls.length) return undefined;
    const server: { urls: string[]; username?: string; credential?: string } = { urls };
    if (process.env.TURN_USERNAME) server.username = process.env.TURN_USERNAME;
    if (process.env.TURN_CREDENTIAL) server.credential = process.env.TURN_CREDENTIAL;
    return [server];
  })(),
  // 'all' (default) or 'relay'. Relay forces media through TURN, hiding
  // participant IPs from the SFU; only useful with your own TURN server.
  iceTransportPolicy: (process.env.ICE_TRANSPORT_POLICY === 'relay' ? 'relay' : 'all') as 'all' | 'relay',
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
};

// WebRTC codecs. VP9/VP8 enable simulcast + SVC (the foundation of the
// active-speaker forwarding that lets one room hold 500 people).
export const mediaCodecs: mediasoup.types.RouterRtpCodecCapability[] = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
  {
    kind: 'video',
    mimeType: 'video/VP9',
    clockRate: 90000,
    parameters: { 'x-google-start-bitrate': 1000 },
  },
  {
    kind: 'video',
    mimeType: 'video/VP8',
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