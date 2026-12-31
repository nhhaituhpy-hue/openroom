export interface CaptionCommit {
  id: number;
  peerId: string;
  displayName: string;
  lang: string;
  text: string;
  ts: number;
  startSec?: number;
  endSec?: number;
}

export interface CaptionPartial {
  peerId: string;
  displayName: string;
  lang: string;
  text: string;
  ts: number;
}

const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const MAX_ENTRIES = 2000;
const MAX_TOTAL_CHARS = 300_000;
export const MAX_COMMIT_CHARS = 500;
export const MAX_PARTIAL_CHARS = 300;
const PARTIAL_MIN_INTERVAL_MS = 200;
const COMMIT_WINDOW_MS = 60_000;
const COMMIT_MAX_PER_WINDOW = 30;

export function validCaptionLang(lang: unknown): lang is string {
  return typeof lang === 'string' && LANG_RE.test(lang);
}

export function sanitizeCaptionText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

interface RoomBuffer {
  nextId: number;
  totalChars: number;
  entries: CaptionCommit[];
}

export class RoomTranscriptStore {
  private readonly rooms = new Map<string, RoomBuffer>();
  private readonly lastPartialAt = new Map<string, number>();
  private readonly commitTimestamps = new Map<string, number[]>();
  private readonly summarizing = new Set<string>();

  allowPartial(peerId: string, now = Date.now()): boolean {
    const prev = this.lastPartialAt.get(peerId) ?? 0;
    if (now - prev < PARTIAL_MIN_INTERVAL_MS) return false;
    this.lastPartialAt.set(peerId, now);
    return true;
  }

  allowCommit(peerId: string, now = Date.now()): boolean {
    const cutoff = now - COMMIT_WINDOW_MS;
    const prev = (this.commitTimestamps.get(peerId) ?? []).filter(ts => ts > cutoff);
    if (prev.length >= COMMIT_MAX_PER_WINDOW) {
      this.commitTimestamps.set(peerId, prev);
      return false;
    }
    prev.push(now);
    this.commitTimestamps.set(peerId, prev);
    return true;
  }

  appendCommit(
    roomId: string,
    input: Omit<CaptionCommit, 'id'>,
  ): CaptionCommit {
    let buf = this.rooms.get(roomId);
    if (!buf) {
      buf = { nextId: 1, totalChars: 0, entries: [] };
      this.rooms.set(roomId, buf);
    }
    const entry: CaptionCommit = {
      id: buf.nextId++,
      peerId: input.peerId,
      displayName: input.displayName,
      lang: input.lang,
      text: input.text,
      ts: input.ts,
      ...(typeof input.startSec === 'number' && Number.isFinite(input.startSec) ? { startSec: input.startSec } : {}),
      ...(typeof input.endSec === 'number' && Number.isFinite(input.endSec) ? { endSec: input.endSec } : {}),
    };
    buf.entries.push(entry);
    buf.totalChars += entry.text.length;
    while (buf.entries.length > MAX_ENTRIES || buf.totalChars > MAX_TOTAL_CHARS) {
      const removed = buf.entries.shift();
      if (!removed) break;
      buf.totalChars -= removed.text.length;
    }
    return entry;
  }

  list(roomId: string): CaptionCommit[] {
    const buf = this.rooms.get(roomId);
    return buf ? [...buf.entries] : [];
  }

  recent(roomId: string, n: number): CaptionCommit[] {
    const buf = this.rooms.get(roomId);
    if (!buf || n <= 0) return [];
    return buf.entries.slice(-n);
  }

  count(roomId: string): number {
    return this.rooms.get(roomId)?.entries.length ?? 0;
  }

  clear(roomId: string): void {
    this.rooms.delete(roomId);
  }

  dropPeer(peerId: string): void {
    this.lastPartialAt.delete(peerId);
    this.commitTimestamps.delete(peerId);
  }

  acquireSummary(roomId: string): (() => void) | null {
    if (this.summarizing.has(roomId)) return null;
    this.summarizing.add(roomId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.summarizing.delete(roomId);
    };
  }
}

export const roomTranscripts = new RoomTranscriptStore();
