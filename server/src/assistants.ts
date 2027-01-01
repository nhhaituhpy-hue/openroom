// Guest assistants: a host may mark a guest as an assistant. An assistant can
// approve people waiting at the door and coordinate speaking, but never
// becomes a host: host-only powers (room settings, polls, Q&A answers) stay
// with hosts.
export interface ActingPeer { role: string; assistant?: boolean; }

export function isAssistant(peer: ActingPeer): boolean {
  return peer.role === 'guest' && peer.assistant === true;
}

export function canApproveGuests(peer: ActingPeer): boolean {
  return peer.role === 'host' || isAssistant(peer);
}

export function canCoordinateSpeak(peer: ActingPeer): boolean {
  return peer.role === 'host' || isAssistant(peer);
}

// Only a host grants or revokes the assistant flag, and never for a host.
export function canGrantAssistant(peer: ActingPeer, target: ActingPeer): boolean {
  return peer.role === 'host' && target.role === 'guest';
}
