// RP-56a: put the organisation's name and logo on every page. The name is
// inserted as text (never as markup) and the logo only as an image from this
// server; without branding the pages look exactly as before.
import { logoUrl, readBranding, withBrand, type BrandingView } from './branding-model';

export async function loadBranding(): Promise<BrandingView | null> {
  try {
    const response = await fetch('/api/branding', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return null;
    return readBranding(await response.json());
  } catch { return null; }
}

export function applyBranding(view: BrandingView | null): void {
  if (!view) return;
  if (view.name !== 'OpenRoom') {
    document.title = withBrand(document.title, view.name);
    for (const element of Array.from(document.querySelectorAll<HTMLElement>('.brand, .brand-name'))) {
      if (element.classList.contains('brand-name')) { element.textContent = view.name; continue; }
      for (const node of Array.from(element.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent?.includes('OpenRoom')) {
          node.textContent = node.textContent.split('OpenRoom').join(view.name);
        }
      }
    }
    for (const link of Array.from(document.querySelectorAll<HTMLElement>('a.brand[aria-label]'))) {
      link.setAttribute('aria-label', withBrand(link.getAttribute('aria-label') ?? '', view.name));
    }
  }
  if (view.accent) {
    const root = document.documentElement.style;
    root.setProperty('--accent', view.accent.accent);
    root.setProperty('--accent-hover', view.accent.accentHover);
    root.setProperty('--accent-ink', view.accent.accentInk);
    root.setProperty('--accent-soft', view.accent.accentSoft);
    root.setProperty('--on-accent', view.accent.onAccent);
  }
  const url = logoUrl(view.hasLogo ? view.logoVersion : null);
  if (!url) return;
  for (const mark of Array.from(document.querySelectorAll<HTMLElement>('.brand-mark'))) {
    const image = document.createElement('img');
    image.className = 'brand-logo';
    image.src = url;
    image.alt = '';
    image.decoding = 'async';
    mark.replaceChildren(image);
  }
}

/** Fetch and apply in one step; used by every page at start-up. */
export async function showBranding(): Promise<void> {
  applyBranding(await loadBranding());
}
