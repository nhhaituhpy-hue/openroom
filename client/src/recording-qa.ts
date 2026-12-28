// RP-46: asking a recording a question. The answer is never generated: it is a
// passage of this session's own text, quoted verbatim with its source. There
// is no model call and no other session in reach — a question that the open
// session cannot support is answered with "no basis", not with a guess.
// Kept self-contained so the question path cannot pick up anything else.
export interface TimedPart { part?: number; durationMs?: number }

function parseTime(line: string): { atMs: number; text: string } | null {
  const m = /^\s*\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]\s*(.*)$/.exec(line);
  if (!m) return null;
  const minutes = Number(m[2]), seconds = Number(m[3]);
  if (minutes > 59 || seconds > 59) return null;
  const text = m[4].trim();
  if (!text) return null;
  return { atMs: ((Number(m[1] ?? 0) * 60 + minutes) * 60 + seconds) * 1000, text };
}

function locate(atMs: number, parts: TimedPart[]): { index: number; offsetMs: number } | null {
  const numbered = parts.length > 0 && parts.every((p) => Number.isInteger(p.part));
  let from = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (numbered && p.part !== i + 1) return null;
    const d = p.durationMs;
    if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) return null;
    if (atMs >= from && atMs < from + d) return { index: i, offsetMs: atMs - from };
    from += d;
  }
  return null;
}

export interface SessionDoc {
  sessionId: string;
  text: string;
  parts: TimedPart[];
}

export type QaAnswer =
  | { ok: true; quote: string; atMs: number | null; source: { index: number; offsetMs: number } | null; coverage: number }
  | { ok: false; reason: 'empty' | 'cross-session' | 'no-basis' };

const STOP = new Set([
  'the', 'and', 'for', 'are', 'was', 'what', 'when', 'where', 'who', 'why', 'how', 'did', 'does', 'with', 'this', 'that', 'from', 'about', 'into', 'you', 'your',
  'is', 'it', 'to', 'of', 'in', 'on', 'at', 'be', 'an', 'by', 'or', 'as', 'not', 'but', 'if', 'then', 'than', 'so', 'do', 'has', 'have', 'had', 'will', 'can',
  'would', 'should', 'there', 'their', 'they', 'we', 'he', 'she', 'i', 'me', 'my', 'our', 'us', 'its', 'were', 'been', 'being', 'am',
  'và', 'của', 'có', 'là', 'các', 'những', 'được', 'cho', 'trong', 'khi', 'nào', 'gì', 'ai', 'sao', 'thế', 'như', 'với', 'này', 'đó', 'một', 'không', 'đã', 'sẽ', 'thì', 'mà', 'ở', 'ra', 'vào', 'để', 'bị', 'hay', 'hoặc', 'tại', 'về',
]);

export function tokens(text: string): string[] {
  const seen = new Set<string>();
  for (const word of text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < 2 || STOP.has(word)) continue;
    seen.add(word);
  }
  return [...seen];
}

interface Passage { line: number; quote: string; atMs: number | null; words: Set<string> }

function passages(text: string): Passage[] {
  const out: Passage[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const timed = parseTime(line);
    const quote = (timed ? timed.text : line).replace(/^[-*+]\s+|^\d+[.)]\s+/, '').replace(/\s+/g, ' ').trim();
    if (!quote) continue;
    out.push({ line: out.length, quote, atMs: timed ? timed.atMs : null, words: new Set(tokens(quote)) });
  }
  return out;
}

/** Only `doc` is searched. `askedSession` must be the open one: a question can
 *  never be answered from another recording. */
export function askRecording(question: string, doc: SessionDoc, askedSession: string): QaAnswer {
  const wanted = tokens(question);
  if (!wanted.length) return { ok: false, reason: 'empty' };
  if (askedSession !== doc.sessionId) return { ok: false, reason: 'cross-session' };
  let best: { p: Passage; hits: number; coverage: number } | undefined;
  for (const p of passages(doc.text)) {
    const hits = wanted.filter((w) => p.words.has(w)).length;
    const coverage = hits / wanted.length;
    if (!best || coverage > best.coverage || (coverage === best.coverage && hits > best.hits)) best = { p, hits, coverage };
  }
  // Half the meaningful words must be in one passage; less than that is not a basis.
  if (!best || best.coverage < 0.5) return { ok: false, reason: 'no-basis' };
  const source = best.p.atMs === null ? null : locate(best.p.atMs, doc.parts);
  return { ok: true, quote: best.p.quote, atMs: best.p.atMs, source, coverage: best.coverage };
}
