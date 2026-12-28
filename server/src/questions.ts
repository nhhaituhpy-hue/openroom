// Q&A: questions live only for the current session, in memory. Any joined
// peer may add one; only a host may mark one answered. Nothing is stored.
export const QUESTION_MAX_LENGTH = 300;
export const QUESTION_MAX_ITEMS = 200;

export interface Question {
  id: string;
  peerId: string;
  displayName: string;
  text: string;
  ts: number;
  answered: boolean;
}

export class QuestionStore {
  private items: Question[] = [];
  private seq = 0;

  add(input: { peerId: string; displayName: string; text: unknown }, now = Date.now()): Question | undefined {
    const text = String(input.text ?? '').trim().slice(0, QUESTION_MAX_LENGTH);
    if (!text) return undefined;
    if (this.items.length >= QUESTION_MAX_ITEMS) return undefined;
    const item: Question = {
      id: `q${++this.seq}`,
      peerId: input.peerId,
      displayName: input.displayName,
      text,
      ts: now,
      answered: false,
    };
    this.items.push(item);
    return { ...item };
  }

  list(): Question[] {
    return this.items.map((item) => ({ ...item }));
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
    this.seq = 0;
  }
}
