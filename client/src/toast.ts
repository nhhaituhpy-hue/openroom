// Small stacked notifications for the meeting room (pattern: Lucian #435 —
// at most three, newest on top, timers pause while the stack is hovered or
// focused). A toast with the same key replaces the previous one instead of
// piling up, which matters when fifty people raise a hand in a minute.

import { icon } from './icons';
import { t } from './i18n';

export interface ToastOptions {
  key?: string;
  tone?: 'info' | 'ok' | 'warn' | 'error';
  action?: { label: string; run: () => void };
  /** Stay until dismissed (connection lost, device errors). */
  sticky?: boolean;
  ms?: number;
}

interface Live {
  key: string;
  el: HTMLElement;
  sticky: boolean;
  left: number;
  startedAt: number;
  timer: number | null;
}

const MAX = 3;
const ICONS = { info: 'hand', ok: 'check', warn: 'alert-triangle', error: 'alert-triangle' } as const;

let root: HTMLElement | null = null;
let paused = false;
let seq = 0;
const live: Live[] = [];

function arm(item: Live): void {
  if (item.sticky || paused) return;
  item.startedAt = Date.now();
  item.timer = window.setTimeout(() => dismiss(item), item.left);
}

function hold(item: Live): void {
  if (item.timer === null) return;
  window.clearTimeout(item.timer);
  item.timer = null;
  item.left = Math.max(1500, item.left - (Date.now() - item.startedAt));
}

function dismiss(item: Live): void {
  const i = live.indexOf(item);
  if (i === -1) return;
  live.splice(i, 1);
  if (item.timer !== null) window.clearTimeout(item.timer);
  // Removing the focused toast must not drop keyboard focus onto <body>.
  if (item.el.contains(document.activeElement)) {
    (document.querySelector<HTMLElement>('#toggle-people') ?? document.body).focus();
  }
  item.el.remove();
}

function ensureRoot(): HTMLElement | null {
  if (root?.isConnected) return root;
  root = document.querySelector<HTMLElement>('#toasts');
  if (!root) return null;
  const setPaused = (v: boolean): void => {
    if (paused === v) return;
    paused = v;
    for (const item of live) {
      if (v) hold(item);
      else arm(item);
    }
  };
  root.addEventListener('pointerenter', () => setPaused(true));
  root.addEventListener('pointerleave', () => setPaused(root!.contains(document.activeElement)));
  root.addEventListener('focusin', () => setPaused(true));
  root.addEventListener('focusout', () => setPaused(false));
  return root;
}

export function toast(text: string, opts: ToastOptions = {}): void {
  const host = ensureRoot();
  if (!host) return;
  const key = opts.key ?? `t${++seq}`;
  const prev = live.find((x) => x.key === key);
  if (prev) dismiss(prev);

  const tone = opts.tone ?? 'info';
  const el = document.createElement('div');
  el.className = `toast tone-${tone}`;
  el.innerHTML = `<span class="toast-ico">${icon(ICONS[tone], 18)}</span><span class="toast-text"></span>`;
  el.querySelector('.toast-text')!.textContent = text;

  const item: Live = { key, el, sticky: !!opts.sticky, left: opts.ms ?? 6000, startedAt: 0, timer: null };

  if (opts.action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = opts.action.label;
    btn.addEventListener('click', () => {
      opts.action!.run();
      dismiss(item);
    });
    el.appendChild(btn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', t('toast.dismiss'));
  close.innerHTML = icon('x', 16);
  close.addEventListener('click', () => dismiss(item));
  el.appendChild(close);

  live.push(item);
  host.prepend(el);
  while (live.length > MAX) {
    const oldest = live.find((x) => !x.sticky) ?? live[0];
    if (oldest === item) break;
    dismiss(oldest);
  }
  arm(item);
}

export function dismissToast(key: string): void {
  const item = live.find((x) => x.key === key);
  if (item) dismiss(item);
}

export function clearToasts(): void {
  for (const item of [...live]) dismiss(item);
}
