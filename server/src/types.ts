// Shared public types between the SFU and the signaling layer.

export type MediaType = 'mic' | 'webcam' | 'screen';

export interface PeerPublic {
  id: string;
  displayName: string;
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