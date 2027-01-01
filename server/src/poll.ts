// Quick poll: one poll at a time for the session, 2–4 options, one ballot per
// peer that can be changed until the host closes the poll. Memory only.
export const POLL_MAX_OPTIONS = 4;
export const POLL_MIN_OPTIONS = 2;
export const POLL_OPTION_MAX_LENGTH = 80;

export interface PollOption { id: string; text: string; votes: number; }
export interface Poll { id: string; question: string; options: PollOption[]; open: boolean; ts: number; }

export class PollStore {
  private poll: Poll | undefined;
  private ballots = new Map<string, string>();
  private seq = 0;

  // Only a host may open a poll; a guest's attempt is refused.
  open(role: string, question: unknown, options: unknown, now = Date.now()): Poll | undefined {
    if (role !== 'host') return undefined;
    if (this.poll?.open) return undefined;
    const text = String(question ?? '').trim().slice(0, POLL_OPTION_MAX_LENGTH);
    const raw = Array.isArray(options) ? options : [];
    const labels = raw.map((o) => String(o ?? '').trim().slice(0, POLL_OPTION_MAX_LENGTH)).filter(Boolean);
    if (!text || labels.length < POLL_MIN_OPTIONS) return undefined;
    if (labels.length > POLL_MAX_OPTIONS) return undefined;
    if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) return undefined;
    this.poll = {
      id: `poll${++this.seq}`,
      question: text,
      options: labels.map((label, index) => ({ id: `o${index + 1}`, text: label, votes: 0 })),
      open: true,
      ts: now,
    };
    this.ballots.clear();
    return this.view();
  }

  // One ballot per peer; voting again replaces the earlier choice.
  vote(optionId: string, peerId: string): boolean {
    if (!this.poll?.open) return false;
    if (!this.poll.options.some((option) => option.id === optionId)) return false;
    this.ballots.set(peerId, optionId);
    return true;
  }

  close(role: string): boolean {
    if (role !== 'host' || !this.poll?.open) return false;
    this.poll.open = false;
    return true;
  }

  view(): Poll | undefined {
    if (!this.poll) return undefined;
    const counts = new Map<string, number>();
    for (const optionId of this.ballots.values()) counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
    return {
      ...this.poll,
      options: this.poll.options.map((option) => ({ ...option, votes: counts.get(option.id) ?? 0 })),
    };
  }

  myVote(peerId: string): string | undefined { return this.ballots.get(peerId); }
}
