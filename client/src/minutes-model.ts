// RP-43: a minutes list that only links a timestamp the source text actually
// carries, and only when the recording covers that moment. Nothing here
// invents a time: a segment without a literal [mm:ss] stays unlinked, and a
// timestamp that lands in a hole of the recording is marked, not moved.
export interface TimedPart {
  part?: number;
  durationMs?: number;
}

export interface Span {
  /** Index in the parts array. */
  index: number;
  fromMs: number;
  toMs: number;
}

export interface Coverage {
  spans: Span[];
  /** True when a part is missing or its length is unknown, so later times
   *  cannot be placed in the recording. */
  broken: boolean;
}

export interface MinuteSegment {
  atMs: number;
  text: string;
  source: { index: number; offsetMs: number } | null;
  note: 'gap' | 'beyond' | null;
}

export interface MinutesDoc {
  segments: MinuteSegment[];
  /** Lines without a leading timestamp: kept as text, never linked. */
  loose: string[];
  warnings: ('no-timestamps' | 'gap' | 'beyond' | 'unlinked')[];
  linked: number;
}

/** Cumulative spans of a recording. A missing part number or an unknown
 *  duration breaks the timeline: nothing after it can be located honestly. */
export function coverage(parts: TimedPart[]): Coverage {
  const spans: Span[] = [];
  const numbered = parts.length > 0 && parts.every((p) => Number.isInteger(p.part));
  let at = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (numbered && p.part !== i + 1) return { spans, broken: true };
    const d = p.durationMs;
    if (typeof d !== 'number' || !Number.isFinite(d) || d <= 0) return { spans, broken: true };
    spans.push({ index: i, fromMs: at, toMs: at + d });
    at += d;
  }
  return { spans, broken: false };
}

/** `[mm:ss]` or `[h:mm:ss]` at the start of a line. */
export function parseTime(line: string): { atMs: number; text: string } | null {
  const m = /^\s*\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]\s*(.*)$/.exec(line);
  if (!m) return null;
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  if (minutes > 59 || seconds > 59) return null;
  const atMs = ((Number(m[1] ?? 0) * 60 + minutes) * 60 + seconds) * 1000;
  const text = m[4].trim();
  if (!text) return null; // a bare clock is not a segment
  return { atMs, text };
}

export function locate(atMs: number, parts: TimedPart[]): { index: number; offsetMs: number } | null {
  if (!Number.isFinite(atMs) || atMs < 0) return null;
  for (const span of coverage(parts).spans) {
    if (atMs >= span.fromMs && atMs < span.toMs) return { index: span.index, offsetMs: atMs - span.fromMs };
  }
  return null;
}

export function buildMinutes(text: string, parts: TimedPart[]): MinutesDoc {
  const { spans, broken } = coverage(parts);
  const segments: MinuteSegment[] = [];
  const loose: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const timed = parseTime(line);
    if (!timed) {
      loose.push(line);
      continue;
    }
    const hit = locate(timed.atMs, parts);
    let note: MinuteSegment['note'] = null;
    if (!hit) note = broken ? 'gap' : 'beyond';
    segments.push({ atMs: timed.atMs, text: timed.text, source: hit, note });
  }
  const warnings: MinutesDoc['warnings'] = [];
  if (!segments.length) warnings.push('no-timestamps');
  if (broken) warnings.push('gap');
  if (segments.some((s) => s.note === 'beyond')) warnings.push('beyond');
  if (segments.some((s) => s.note === 'gap')) warnings.push('unlinked');
  return { segments, loose, warnings, linked: segments.filter((s) => s.source).length };
}

/** Total known length, or null when a part length is unknown. */
export function totalMs(parts: TimedPart[]): number | null {
  const { spans, broken } = coverage(parts);
  return broken ? null : spans.length ? spans[spans.length - 1].toMs : 0;
}
