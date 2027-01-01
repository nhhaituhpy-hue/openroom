// RP-38: a presenter's pointer over the shared screen. The position is kept
// as a fraction of the content area (0..1), so it lands in the same place in
// every window size; the pointer belongs to a peer who is sharing right now.
export interface PointerPosition {
  x: number;
  y: number;
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

export function normalizePointer(input: unknown): PointerPosition | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

// The pointer is only valid while the peer still owns a screen producer.
export function pointerAllowed(sharing: boolean): boolean {
  return sharing === true;
}
