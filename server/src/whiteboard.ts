// RP-36: a basic whiteboard. One person draws (the host), everyone else
// watches; the board is cleared by the host. Points are normalised to 0..1 so
// a board looks the same at any window size, and each room has its own board.
export interface Stroke {
  id: string;
  color: string;
  width: number;
  points: [number, number][];
}

export const BOARD_MAX_STROKES = 500;
export const BOARD_MAX_POINTS = 400;
const COLORS = ['#1f1a17', '#b4552d', '#2f6f4f', '#2b5f8a', '#8a2b5f'];

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

export function normalizeStroke(input: unknown): Stroke | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.points) || raw.points.length < 2 || raw.points.length > BOARD_MAX_POINTS) return null;
  const points: [number, number][] = [];
  for (const p of raw.points) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([clamp01(x), clamp01(y)]);
  }
  const width = Number(raw.width);
  if (!Number.isFinite(width) || width < 1 || width > 32) return null;
  const color = typeof raw.color === 'string' && COLORS.includes(raw.color) ? raw.color : COLORS[0];
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(raw.id) ? raw.id : `s${points.length}x${Math.floor(points[0][0] * 1e6)}`;
  return { id, color, width: Math.round(width), points };
}

export class BoardStore {
  private strokes: Stroke[] = [];

  view(): Stroke[] {
    return this.strokes;
  }

  draw(input: unknown): Stroke | null {
    const stroke = normalizeStroke(input);
    if (!stroke) return null;
    this.strokes.push(stroke);
    if (this.strokes.length > BOARD_MAX_STROKES) this.strokes.splice(0, this.strokes.length - BOARD_MAX_STROKES);
    return stroke;
  }

  clear(): void {
    this.strokes = [];
  }
}
