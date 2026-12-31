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

// Use the unbranded strings for later renames and resets, not the last
// organisation name. All names remain text and never become HTML.
const defaults = new WeakMap<Node, string>();
function original(node: Node, value: string): string {
  if (!defaults.has(node)) defaults.set(node, value);
  return defaults.get(node)!;
}
const defaultMarks = new WeakMap<HTMLElement, Node[]>();

export function applyBranding(view: BrandingView | null): void {
  if (!view) return;
  document.title = withBrand(original(document, document.title), view.name);
  for (const element of document.querySelectorAll<HTMLElement>('.brand, .brand-name')) {
    if (element.classList.contains('brand-name')) { element.textContent = view.name; continue; }
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const text = original(node, node.textContent ?? '');
      if (text.includes('OpenRoom')) node.textContent = withBrand(text, view.name);
    }
    const label = element.getAttribute('aria-label');
    if (label) element.setAttribute('aria-label', withBrand(original(element, label), view.name));
  }
  if (view.accent) {
    const root = document.documentElement.style;
    root.setProperty('--accent', view.accent.accent);
    root.setProperty('--accent-hover', view.accent.accentHover);
    root.setProperty('--accent-ink', view.accent.accentInk);
    root.setProperty('--accent-soft', view.accent.accentSoft);
    root.setProperty('--on-accent', view.accent.onAccent);
  } else {
    for (const key of ['--accent', '--accent-hover', '--accent-ink', '--accent-soft', '--on-accent']) {
      document.documentElement.style.removeProperty(key);
    }
  }
  const url = logoUrl(view.hasLogo ? view.logoVersion : null);
  for (const mark of Array.from(document.querySelectorAll<HTMLElement>('.brand-mark'))) {
    if (!url) {
      const svg = defaultMarks.get(mark);
      if (svg) { mark.replaceChildren(...svg); defaultMarks.delete(mark); }
      continue;
    }
    if (!defaultMarks.has(mark)) defaultMarks.set(mark, Array.from(mark.childNodes));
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
