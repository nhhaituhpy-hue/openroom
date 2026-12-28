// RP-56b: derive a small accent palette from one chosen colour and refuse any
// colour that would break contrast. The paper is fixed (#f4ecd8) and the
// surface (#fffaf0), so the checks are against those real backgrounds.
export const PAPER = '#f4ecd8';
export const SURFACE = '#fffaf0';
export const INK = '#2a2017';

export interface AccentPalette {
  base: string; accent: string; accentHover: string; accentInk: string; accentSoft: string; onAccent: string;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (rgb: [number, number, number]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

export function luminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Mix two hex colours; amount is the share of `b`. */
export function mixHex(a: string, b: string, amount: number): string {
  const ra = hexToRgb(a)!, rb = hexToRgb(b)!;
  return rgbToHex([ra[0] + (rb[0] - ra[0]) * amount, ra[1] + (rb[1] - ra[1]) * amount, ra[2] + (rb[2] - ra[2]) * amount]);
}
function darken(hex: string, amount: number): string { return mixHex(hex, '#000000', amount); }
function lighten(hex: string, amount: number): string { return mixHex(hex, '#ffffff', amount); }

/** Nearest colour along the dark/light ramp that reaches `target` against `against`. */
function reach(hex: string, against: string, target: number, toward: 'dark' | 'light'): string | null {
  for (let step = 1; step <= 20; step += 1) {
    const candidate = toward === 'dark' ? darken(hex, step * 0.05) : lighten(hex, step * 0.05);
    if (contrastRatio(candidate, against) >= target) return candidate;
  }
  return null;
}

/**
 * Build the palette for a chosen colour, or null when it cannot meet the
 * contrast rules: the accent itself must stand out on the paper (3:1 for
 * controls), the ink must be readable on the surface and on the soft tint
 * (4.5:1), and text on the accent must reach 4.5:1.
 */
export function deriveAccent(base: string): AccentPalette | null {
  if (!hexToRgb(base)) return null;
  const accent = base.toLowerCase();
  if (contrastRatio(accent, PAPER) < 3) return null;
  const onAccent = contrastRatio(accent, '#fffaf0') >= 4.5 ? '#fffaf0' : contrastRatio(accent, INK) >= 4.5 ? INK : null;
  if (!onAccent) return null;
  const accentInk = contrastRatio(accent, SURFACE) >= 4.5 ? darken(accent, 0.15) : reach(accent, SURFACE, 4.5, 'dark');
  if (!accentInk) return null;
  const accentSoft = lighten(accent, 0.78);
  if (contrastRatio(accentInk, accentSoft) < 4.5) return null;
  const accentHover = darken(accent, 0.12);
  if (contrastRatio(accentHover, onAccent) < 4.5) return null;
  return { base: accent, accent, accentHover, accentInk, accentSoft, onAccent };
}
