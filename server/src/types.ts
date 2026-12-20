// Shared public types between the SFU and the signaling layer.

export type MediaType = 'mic' | 'webcam' | 'screen';

// In-room role. A session with role 'admin' (see auth.ts) joins rooms as
// 'host' — the two share the same in-room privileges.
export type PeerRole = 'host' | 'guest';

export interface PeerPublic {
  id: string;
  displayName: string;
  role: PeerRole;
  canSpeak: boolean;
  shareId: string | null;
  shareApproved: boolean;
  handRaised: boolean;
  // ms epoch; 0 when the hand is down. Orders the raise-hand queue.
  handRaisedAt: number;
  joinedAt: number;
  hasAudio: boolean;
  hasVideo: boolean;
  hasScreen: boolean;
}

export interface ChatMessage {
  peerId: string;
  displayName: string;
  text: string;
  ts: number;
}