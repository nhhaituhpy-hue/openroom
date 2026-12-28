// RP-39: notes drawn over the shared screen. They live in memory next to the
// screen they belong to: the layer is keyed by the screen producer, so a new
// share starts with a blank layer and nothing is ever written to the source.
import { normalizeStroke, type Stroke } from './whiteboard.js';

export const ANNOT_MAX_STROKES = 200;

export class AnnotationStore {
  private producerId: string | null = null;
  private strokes: Stroke[] = [];

  view(): { producerId: string | null; strokes: Stroke[] } {
    return { producerId: this.producerId, strokes: this.strokes };
  }

  // A different screen (or the first one) gets a fresh layer.
  reset(producerId: string): boolean {
    const changed = this.producerId !== producerId;
    this.producerId = producerId;
    this.strokes = [];
    return changed;
  }

  clear(producerId: string): boolean {
    if (this.producerId !== producerId) return false;
    this.strokes = [];
    return true;
  }

  draw(producerId: string, input: unknown): Stroke | null {
    if (this.producerId !== producerId) return null;
    const stroke = normalizeStroke(input);
    if (!stroke) return null;
    this.strokes.push(stroke);
    if (this.strokes.length > ANNOT_MAX_STROKES) this.strokes.splice(0, this.strokes.length - ANNOT_MAX_STROKES);
    return stroke;
  }

  erase(producerId: string, id: unknown): boolean {
    if (this.producerId !== producerId || typeof id !== 'string') return false;
    const before = this.strokes.length;
    this.strokes = this.strokes.filter((s) => s.id !== id);
    return this.strokes.length !== before;
  }
}

const stores = new Map<string, AnnotationStore>();

export function annotationStoreFor(roomId: string): AnnotationStore {
  let store = stores.get(roomId);
  if (!store) { store = new AnnotationStore(); stores.set(roomId, store); }
  return store;
}
