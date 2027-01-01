// Pure layout maths for the meeting stage. Tiles are absolutely positioned
// inside one container, so a layout is just a list of rectangles: nothing is
// re-parented when the mode changes and video elements keep playing.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const WIDE = 16 / 9;

/** Largest rect of the given aspect that fits inside the area, centred. */
export function fitRect(area: Rect, aspect: number): Rect {
  let w = area.w;
  let h = w / aspect;
  if (h > area.h) {
    h = area.h;
    w = h * aspect;
  }
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

/** How many tiles the grid shows before the rest collapse into "+N". */
export function gridCapacity(W: number): number {
  return W < 600 ? 6 : W < 1000 ? 9 : 12;
}

/**
 * Equal tiles, as large as the area allows. Tries every column count and keeps
 * the one with the widest tile; a short last row is centred. Tiles are 16:9
 * and grow taller (down to 4:3) when the stage has height to spare.
 */
export function gridRects(n: number, W: number, H: number, gap: number): Rect[] {
  if (n <= 0 || W <= 0 || H <= 0) return [];
  const aspect = W < 600 ? 4 / 3 : WIDE;
  let best = { cols: 1, w: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const w = Math.min((W - gap * (cols - 1)) / cols, ((H - gap * (rows - 1)) / rows) * aspect);
    if (w > best.w) best = { cols, w };
  }
  const { cols } = best;
  const rows = Math.ceil(n / cols);
  const w = Math.floor(best.w);
  const h = Math.floor(Math.max(w / aspect, Math.min(w / (4 / 3), (H - gap * (rows - 1)) / rows)));
  const y0 = (H - (rows * h + (rows - 1) * gap)) / 2;
  const rects: Rect[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const inRow = row === rows - 1 ? n - row * cols : cols;
    const x0 = (W - (inRow * w + (inRow - 1) * gap)) / 2;
    rects.push({ x: x0 + (i - row * cols) * (w + gap), y: y0 + row * (h + gap), w, h });
  }
  return rects;
}

export interface SpotlightPlan {
  main: Rect;
  /** Filmstrip slots, in order. Use the first N; the count is the capacity. */
  slots: Rect[];
}

/**
 * One large tile plus a filmstrip, laid out as a single centred block: the
 * strip sits beside the main tile on a wide stage and under it on a narrow one,
 * and always spans exactly the main tile's edge.
 *
 * `aspect` is the main tile's shape. A shared screen passes its real aspect so
 * the picture fits above its name rail; a camera passes nothing and gets 16:9 on
 * wide stages and up to 3:4 on a phone held upright.
 */
export function spotlightPlan(W: number, H: number, gap: number, withStrip: boolean, aspect?: number): SpotlightPlan {
  const shape = Math.min(2.4, Math.max(0.45, aspect ?? WIDE));
  if (!withStrip) return { main: fitRect({ x: 0, y: 0, w: W, h: H }, shape), slots: [] };

  // When width limits the slide, spend spare vertical space on the name
  // rail (44px) and top inset (4px), not on shrinking the picture twice.
  const shareHeight = (height: number, available: number) =>
    aspect ? Math.min(available, height + 48) : height;
  const slots: Rect[] = [];
  // A bottom strip can swallow a short landscape slide, especially with a
  // request or the dock open. Let the preview sit alongside it instead.
  if ((W >= 760 && W > H * 1.1) || (aspect && W >= 300 && W > H * 1.8)) {
    const tileW = Math.round(Math.min(248, Math.max(W < 760 ? 96 : 168, W * 0.2)));
    const fit = fitRect({ x: 0, y: 0, w: W - tileW - gap, h: H }, shape);
    fit.h = shareHeight(fit.h, H);
    fit.y = (H - fit.h) / 2;
    const n = Math.max(1, Math.floor((fit.h + gap) / (tileW / WIDE + gap)));
    const tileH = (fit.h - gap * (n - 1)) / n;
    const x0 = (W - (fit.w + gap + tileW)) / 2;
    for (let i = 0; i < n; i++) slots.push({ x: x0 + fit.w + gap, y: fit.y + i * (tileH + gap), w: tileW, h: tileH });
    return { main: { x: x0, y: fit.y, w: fit.w, h: fit.h }, slots };
  }

  const base = W < 420 ? 72 : 84;
  let mainW: number;
  let mainH: number;
  if (aspect) {
    const fit = fitRect({ x: 0, y: 0, w: W, h: H - base - gap }, shape);
    mainW = fit.w;
    mainH = shareHeight(fit.h, H - base - gap);
  } else {
    const areaH = H - base - gap;
    mainH = Math.min(areaH, Math.max(W / WIDE, Math.min(areaH, W / (3 / 4))));
    mainW = Math.min(W, mainH * WIDE);
  }
  // A wide main tile on a tall phone leaves room for more rows of people.
  const stripW = Math.max(mainW, Math.min(W, 3 * base * (4 / 3) + 2 * gap));
  const perRow = Math.max(1, Math.floor((stripW + gap) / (base * (4 / 3) + gap)));
  const rows = Math.min(3, Math.max(1, Math.floor((H - mainH) / (base + gap))));
  const tileW = (stripW - gap * (perRow - 1)) / perRow;
  const tileH = Math.max(base, Math.min((H - mainH - rows * gap) / rows, tileW * 0.85));
  const y0 = (H - (mainH + rows * (tileH + gap))) / 2;
  const sx = (W - stripW) / 2;
  for (let i = 0; i < perRow * rows; i++) {
    slots.push({
      x: sx + (i % perRow) * (tileW + gap),
      y: y0 + mainH + gap + Math.floor(i / perRow) * (tileH + gap),
      w: tileW,
      h: tileH,
    });
  }
  return { main: { x: (W - mainW) / 2, y: y0, w: mainW, h: mainH }, slots };
}

/** Stable colour slot for a name, so a person keeps their avatar colour. */
export function toneOf(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 6;
}

/** Lower-case and strip Vietnamese diacritics so "nguyet" finds "Nguyệt". */
export function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/** Simulcast layer worth decoding for a tile of this width. */
export function layerFor(width: number): number {
  return width >= 640 ? 2 : width >= 300 ? 1 : 0;
}

/** Map insertion order is admission order and is unchanged by peer updates. */
export function galleryPage<T extends { role: 'host' | 'guest' }>(
  peers: Iterable<T>, index: number, budget: number, width = 0,
) {
  budget = Math.max(1, Math.min(Math.floor(budget), gridCapacity(width)));
  const all = [...peers].filter(p => p.role === 'guest');
  const pages = Math.max(1, Math.ceil(all.length / budget));
  index = Math.max(0, Math.min(index, pages - 1));
  const start = index * budget;
  return { index, pages, guests: all.slice(start, start + budget) };
}
