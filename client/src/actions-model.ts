// RP-44: action items drawn from a summary draft. Nothing here assigns an
// owner or a due date: a field is either typed in by a person who is allowed
// to confirm it, or it stays empty and is reported as missing. Confirmed items
// live in the page; nothing is sent anywhere.
export interface ActionDraft {
  /** Stable within one document, derived from the line order. */
  id: string;
  text: string;
  owner: string | null;
  due: string | null;
  /** Fields the draft does not state; they are never filled in automatically. */
  missing: ('owner' | 'due')[];
}

export interface ActionConfirmed extends ActionDraft {
  confirmedBy: string;
  confirmedAt: number;
}

const HEADING = /^\s{0,3}#{1,6}\s*(actions?|action items?|next steps|việc cần làm|hành động|nhiệm vụ)\b/i;
const OTHER_HEADING = /^\s{0,3}#{1,6}\s+\S/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/;
const CHECKBOX = /^\s*[-*+]\s+\[ \]\s+(.+)$/;

/** Lines that read as a task: an unchecked box anywhere, or a bullet under an
 *  actions heading. Owners and due dates are not parsed out of prose — an
 *  inferred owner is an invented owner. */
export function extractActions(text: string): ActionDraft[] {
  const lines = text.split(/\r?\n/);
  const found: string[] = [];
  let inActions = false;
  for (const line of lines) {
    if (CHECKBOX.test(line)) {
      found.push(CHECKBOX.exec(line)![1].trim());
      continue;
    }
    if (HEADING.test(line)) {
      inActions = true;
      continue;
    }
    if (OTHER_HEADING.test(line)) {
      inActions = false;
      continue;
    }
    if (!inActions) continue;
    const bullet = BULLET.exec(line);
    if (bullet) found.push(bullet[1].trim());
  }
  const seen = new Set<string>();
  const items: ActionDraft[] = [];
  for (const text of found) {
    if (!text || seen.has(text)) continue;
    seen.add(text);
    items.push({ id: `a${items.length + 1}`, text, owner: null, due: null, missing: ['owner', 'due'] });
  }
  return items;
}

/** A confirmation needs a person and a task; empty fields are allowed but
 *  stay listed as missing. The confirm button is the only way in. */
export function confirmAction(draft: ActionDraft, input: { by: string; owner?: string; due?: string; now: number }):
  { ok: true; item: ActionConfirmed } | { ok: false; reason: 'no-confirmer' | 'no-text' | 'bad-due' } {
  const by = input.by.trim();
  if (!by) return { ok: false, reason: 'no-confirmer' };
  if (!draft.text.trim()) return { ok: false, reason: 'no-text' };
  const owner = (input.owner ?? '').trim() || null;
  const due = (input.due ?? '').trim() || null;
  if (due !== null && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { ok: false, reason: 'bad-due' };
  const missing: ('owner' | 'due')[] = [];
  if (!owner) missing.push('owner');
  if (!due) missing.push('due');
  return { ok: true, item: { ...draft, owner, due, missing, confirmedBy: by, confirmedAt: input.now } };
}

export function confirmedOnly(items: ActionConfirmed[]): ActionConfirmed[] {
  return items.filter((item) => item.confirmedBy.trim() && item.text.trim());
}

/** Plain text for the clipboard: confirmed items only, missing fields shown
 *  as words, never guessed. */
export function actionsText(items: ActionConfirmed[]): string {
  return confirmedOnly(items)
    .map((item) => `- ${item.text}${item.owner ? ` — ${item.owner}` : ''}${item.due ? ` — ${item.due}` : ''}`)
    .join('\n');
}
