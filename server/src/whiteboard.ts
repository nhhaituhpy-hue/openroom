// RP-36: a basic whiteboard. One person draws (the host), everyone else
// watches; the board is cleared by the host. Points are normalised to 0..1 so
// a board looks the same at any window size, and each room has its own board.
export interface Stroke {
  id: string;
  color: string;
  width: number;
  points: [number, number][];
}

export interface BoardImage {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  data: string; // base64 JPEG, no data: prefix
}

export const BOARD_MAX_STROKES = 500;
export const BOARD_MAX_IMAGES = 12;
export const BOARD_IMAGE_MAX_BYTES = 400 * 1024;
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

export function normalizeImage(input: unknown): BoardImage | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const data = typeof raw.data === 'string' ? raw.data : '';
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length < 16) return null;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 100 || bytes.length > BOARD_IMAGE_MAX_BYTES) return null;
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) return null; // JPEG only
  const num = (v: unknown, min: number, max: number): number | null => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  const x = num(raw.x, 0, 1);
  const y = num(raw.y, 0, 1);
  const w = num(raw.w, 0.02, 1);
  const h = num(raw.h, 0.02, 1);
  if (x === null || y === null || w === null || h === null) return null;
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(raw.id) ? raw.id : `img${Math.floor(x * 1e4)}x${Math.floor(y * 1e4)}`;
  return { id, x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y), data };
}

export class BoardStore {
  private strokes: Stroke[] = [];
  private images: BoardImage[] = [];

  view(): { strokes: Stroke[]; images: BoardImage[] } {
    return { strokes: this.strokes, images: this.images };
  }

  drawImage(input: unknown): BoardImage | null {
    const image = normalizeImage(input);
    if (!image) return null;
    this.images.push(image);
    if (this.images.length > BOARD_MAX_IMAGES) this.images.splice(0, this.images.length - BOARD_MAX_IMAGES);
    return image;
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
    this.images = [];
  }
}
