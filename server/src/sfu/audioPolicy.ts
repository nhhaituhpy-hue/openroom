/** Audio forwarding limits for adaptive mode. null means every eligible mic. */
export function adaptiveAudioLimit(peerCount: number): number | null {
  if (peerCount <= 10) return null;
  if (peerCount <= 20) return 6;
  if (peerCount <= 50) return 4;
  return 3;
}

export const AUDIO_EXPAND_STABLE_MS = 3000;

export function audioLimitRank(limit: number | null): number {
  return limit === null ? Number.POSITIVE_INFINITY : limit;
}
