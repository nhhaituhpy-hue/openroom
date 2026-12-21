// Signal an arrival, not a render. Keep a burst quiet until arrivals have
// stopped for a moment. No timer, layout read or animation completion gate.
const last = new WeakMap<HTMLElement, number>();

// Existing CSS animations are disabled by the global reduced-motion rule.
// Cancel even an in-flight Web Animation when the preference changes.
export function watchMotion(): void {
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', event => {
    if (!event.matches) return;
    for (const el of document.querySelectorAll('#toggle-people .notify-badge, .cue-symbol, .mic-halo')) {
      for (const animation of el.getAnimations?.() ?? []) animation.cancel();
    }
  });
}

export function signal(badge: HTMLElement, kind: 'bell' | 'hand' | 'share'): void {
  const now = performance.now();
  const previous = last.get(badge);
  last.set(badge, now);
  if (previous !== undefined && now - previous < 1200) return;
  if (!badge.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const symbol = badge.querySelector<HTMLElement>('.cue-symbol')!;
  if (badge.classList.contains('notify-badge')) badge.animate([{ transform: 'scale(.86)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }],
    { duration: 320, easing: 'ease-out' });
  if (kind === 'share') {
    symbol.animate([{ transform: 'translateY(2px)' }, { transform: 'translateY(-3px)' }, { transform: 'none' }], 420);
  } else if (kind === 'hand') {
    symbol.animate([0, -14, 10, -8, 0].map(angle => ({ transform: `rotate(${angle}deg)` })), 540);
  } else {
    symbol.animate([0, -16, 13, -8, 4, 0].map(angle => ({ transform: `rotate(${angle}deg)` })),
      { duration: 560, easing: 'ease-out' });
  }
}

export function micHalo(button: HTMLElement): void {
  if (!button.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  button.querySelector<HTMLElement>('.mic-halo')!.animate([
    { transform: 'scale(.9)', opacity: 0 },
    { transform: 'scale(1.04)', opacity: .9, offset: .24 },
    { transform: 'scale(1.34)', opacity: 0 },
  ], { duration: 880, easing: 'ease-out' });
}
