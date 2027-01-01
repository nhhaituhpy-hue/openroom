// RP-56a: the branding view's pure part — no DOM, no network.
export interface AccentPalette { accent: string; accentHover: string; accentInk: string; accentSoft: string; onAccent: string }
export interface BrandingView { name: string; hasLogo: boolean; logoVersion: string | null; accent: AccentPalette | null; revision: string }

const HEX = /^#[0-9a-f]{6}$/i;
export function readAccent(value: unknown): AccentPalette | null {
  if (!value || typeof value !== 'object') return null;
  const a = value as Record<string, unknown>;
  const keys: (keyof AccentPalette)[] = ['accent', 'accentHover', 'accentInk', 'accentSoft', 'onAccent'];
  if (!keys.every((k) => typeof a[k] === 'string' && HEX.test(a[k] as string))) return null;
  return { accent: a.accent as string, accentHover: a.accentHover as string, accentInk: a.accentInk as string, accentSoft: a.accentSoft as string, onAccent: a.onAccent as string };
}
export const DEFAULT_BRAND_NAME = 'OpenRoom';

export function readBranding(data: unknown): BrandingView | null {
  if (!data || typeof data !== 'object') return null;
  const b = data as Record<string, unknown>;
  if (typeof b.name !== 'string' || !b.name.trim() || Array.from(b.name).length > 60) return null;
  if (typeof b.hasLogo !== 'boolean') return null;
  return {
    name: b.name,
    hasLogo: b.hasLogo,
    logoVersion: typeof b.logoVersion === 'string' ? b.logoVersion : null,
    accent: readAccent(b.accent),
    revision: typeof b.revision === 'string' ? b.revision : '',
  };
}

export const logoUrl = (version: string | null) => (version ? `/api/branding/logo?v=${encodeURIComponent(version)}` : null);

/** Replace the product name in a title or label, keeping the rest of the text. */
export function withBrand(text: string, name: string): string {
  return text.split(DEFAULT_BRAND_NAME).join(name);
}
