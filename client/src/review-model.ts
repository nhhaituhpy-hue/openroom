// RP-45: review questions drafted from a lesson summary. A draft has no answer
// and is never published by itself: a named reviewer writes the answer and
// approves it. Until then the item stays a draft.
export interface ReviewDraft {
  id: string;
  prompt: string;
  /** Always null on a draft: an answer is never taken from the text or guessed. */
  answer: null;
}

export interface ApprovedQuestion {
  id: string;
  prompt: string;
  answer: string;
  approvedBy: string;
  approvedAt: number;
}

const HEADING = /^\s{0,3}#{1,6}\s*(review questions|questions|practice|ôn tập|câu hỏi)\b/i;
const OTHER_HEADING = /^\s{0,3}#{1,6}\s+\S/;
const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/;

/** Questions come only from the draft: a bullet or plain line that ends with a
 *  question mark, inside a questions heading or anywhere a bullet asks one. */
export function extractQuestions(text: string): ReviewDraft[] {
  const out: ReviewDraft[] = [];
  const seen = new Set<string>();
  let inSection = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (HEADING.test(line)) { inSection = true; continue; }
    if (OTHER_HEADING.test(line)) { inSection = false; continue; }
    const bullet = BULLET.exec(line);
    const body = (bullet ? bullet[1] : inSection ? line : '').trim();
    if (!body || !body.endsWith('?')) continue;
    const prompt = body.replace(/\s+/g, ' ');
    if (seen.has(prompt)) continue;
    seen.add(prompt);
    out.push({ id: `q${out.length + 1}`, prompt, answer: null });
  }
  return out;
}

/** Approval needs a named reviewer and a written answer. There is no path that
 *  publishes a question without both. */
export function approveQuestion(draft: ReviewDraft, input: { by: string; answer: string; now: number }):
  { ok: true; item: ApprovedQuestion } | { ok: false; reason: 'no-approver' | 'no-answer' | 'no-prompt' } {
  const prompt = draft.prompt.trim();
  if (!prompt) return { ok: false, reason: 'no-prompt' };
  const by = input.by.trim();
  if (!by) return { ok: false, reason: 'no-approver' };
  const answer = input.answer.trim();
  if (!answer) return { ok: false, reason: 'no-answer' };
  return { ok: true, item: { id: draft.id, prompt, answer, approvedBy: by, approvedAt: input.now } };
}

/** What a class may see: approved items with an answer, and nothing else. */
export function publishedQuestions(items: ApprovedQuestion[]): ApprovedQuestion[] {
  return items.filter((item) => item.prompt.trim() && item.answer.trim() && item.approvedBy.trim());
}

/** Plain text for the clipboard: question, then its answer. */
export function questionsText(items: ApprovedQuestion[]): string {
  return publishedQuestions(items).map((item) => `${item.prompt}\n${item.answer}`).join('\n\n');
}
