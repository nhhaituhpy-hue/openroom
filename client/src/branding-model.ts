// RP-56a: the branding view's pure part — no DOM, no network.
export interface BrandingView { name: string; hasLogo: boolean; logoVersion: string | null; revision: string }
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
    revision: typeof b.revision === 'string' ? b.revision : '',
  };
}

export const logoUrl = (version: string | null) => (version ? `/api/branding/logo?v=${encodeURIComponent(version)}` : null);

/** Replace the product name in a title or label, keeping the rest of the text. */
export function withBrand(text: string, name: string): string {
  return text.split(DEFAULT_BRAND_NAME).join(name);
}
