// Small stacked notifications for the meeting room (pattern: Lucian #435 —
// at most three, newest on top, timers pause while the stack is hovered or
// focused). A toast with the same key replaces the previous one instead of
// piling up, which matters when fifty people raise a hand in a minute.

import { icon } from './icons';
import { t } from './i18n';

export interface ToastOptions {
  key?: string;
  messageKey?: string;
  cue?: 'admission' | 'hand' | 'share' | 'admitted' | 'speak';
  tone?: 'info' | 'ok' | 'warn' | 'error';
  action?: { label: string; run: () => void };
  /** Stay until dismissed (connection lost, device errors). */
  sticky?: boolean;
  ms?: number;
}

interface Live {
  key: string;
  el: HTMLElement;
  action?: ToastOptions['action'];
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
  if (opts.cue) el.dataset.cue = opts.cue;
  const symbol = opts.cue === 'admission' ? 'bell' : opts.cue === 'share' ? 'monitor' : ICONS[tone];
  el.innerHTML = `<span class="toast-ico">${icon(symbol, opts.cue ? 20 : 18)}</span><span class="toast-text"></span>`;
  const message = el.querySelector<HTMLElement>('.toast-text')!;
  if (opts.messageKey) message.dataset.i18n = opts.messageKey;
  message.textContent = text;

  const item: Live = { key, el, action: opts.action, sticky: !!opts.sticky, left: opts.ms ?? 6000, startedAt: 0, timer: null };

  if (opts.action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = opts.action.label;
    btn.addEventListener('click', () => {
      if (!live.includes(item)) return;
      item.action?.run();
      dismiss(item);
    });
    el.appendChild(btn);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.dataset.i18nTitle = 'toast.dismiss';
  close.setAttribute('aria-label', t('toast.dismiss'));
  close.innerHTML = icon('x', 16);
  close.addEventListener('click', () => dismiss(item));
  el.appendChild(close);

  live.push(item);
  host.prepend(el);
  while (live.length > MAX) {
    const available = live.filter(x => !x.el.contains(document.activeElement));
    const oldest = available.find(x => !x.sticky) ?? available[0];
    if (oldest === item) return dismiss(item);
    dismiss(oldest);
  }
  arm(item);
}

// Change an existing notice without replacing a focused button, replaying its
// entrance, or resurrecting a dismissed notice on removal/language changes.
export function updateToast(key: string, text: string, action?: ToastOptions['action'], renew = false): boolean {
  const item = live.find(x => x.key === key);
  if (!item) return false;
  const message = item.el.querySelector('.toast-text')!;
  if (message.textContent !== text) message.textContent = text;
  item.el.querySelector('.toast-close')!.setAttribute('aria-label', t('toast.dismiss'));
  if (action) {
    item.action = action;
    const button = item.el.querySelector('.toast-action')!;
    if (button.textContent !== action.label) button.textContent = action.label;
  }
  if (renew) {
    hold(item);
    item.left = 6000;
    arm(item);
  }
  return true;
}

export function dismissToast(key: string): void {
  const item = live.find((x) => x.key === key);
  if (item) dismiss(item);
}

export function clearToasts(): void {
  for (const item of [...live]) dismiss(item);
}
