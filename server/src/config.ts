import * as os from 'node:os';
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