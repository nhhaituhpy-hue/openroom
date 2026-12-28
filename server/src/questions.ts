// Q&A: questions live only for the current session, in memory. Any joined
// peer may add one; only a host may mark one answered. Nothing is stored.
export const QUESTION_MAX_LENGTH = 300;
export const QUESTION_MAX_ITEMS = 200;
export const QUESTION_INTERVAL_MS = 2000;

export interface Question {
  id: string;
  peerId: string;
  displayName: string;
  text: string;
  ts: number;
  answered: boolean;
  votes: number;
}

export class QuestionStore {
  private items: Array<Omit<Question, 'votes'>> = [];
  private votes = new Map<string, Set<string>>();
  private seq = 0;

  add(input: { peerId: string; displayName: string; text: unknown }, now = Date.now()): Question | undefined {
    const text = String(input.text ?? '').trim().slice(0, QUESTION_MAX_LENGTH);
    if (!text) return undefined;
    if (this.items.length >= QUESTION_MAX_ITEMS) return undefined;
    const item: Omit<Question, 'votes'> = {
      id: `q${++this.seq}`,
      peerId: input.peerId,
      displayName: input.displayName,
      text,
      ts: now,
      answered: false,
    };
    this.items.push(item);
    this.votes.set(item.id, new Set());
    return { ...item, votes: 0 };
  }

  // One vote per peer, and a second call takes it back. Ordering is by votes
  // first, then by the time the question was asked.
  vote(id: string, peerId: string): boolean {
    const ballot = this.votes.get(id);
    if (!ballot) return false;
    if (ballot.has(peerId)) ballot.delete(peerId); else ballot.add(peerId);
    return true;
  }

  list(): Question[] {
    return this.items
      .map((item) => ({ ...item, votes: this.votes.get(item.id)?.size ?? 0 }))
      .sort((a, b) => b.votes - a.votes || a.ts - b.ts);
  }

  // Only a host may change the answered flag; a guest's attempt is refused.
  setAnswered(id: string, answered: boolean, role: string): boolean {
    if (role !== 'host') return false;
    const found = this.items.find((item) => item.id === id);
    if (!found) return false;
    found.answered = answered;
    return true;
  }

  clear(): void {
    this.items = [];
    this.votes.clear();
    this.seq = 0;
  }
}
