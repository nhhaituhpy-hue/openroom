// Per-part upload state of one recording run. A missing answer is never
// reported as saved or as lost: it stays "unclear" until the server answers,
// and the tab keeps a local copy for the parts it could not confirm.
export type PartState = 'sending' | 'confirmed' | 'unclear' | 'rejected';

export interface PartRow {
  part: number;
  name: string;
  size: number;
  state: PartState;
  /** A local copy is kept in this tab so the part can still be downloaded. */
  local: boolean;
}

export interface PartUpload {
  url: string;
  meta: string;
}

export const PART_STATE_KEY: Record<PartState, string> = {
  sending: 'rec.part.sending',
  confirmed: 'rec.part.confirmed',
  unclear: 'rec.part.unclear',
  rejected: 'rec.part.rejected',
};

export class RecordingParts {
  private rows = new Map<number, PartRow>();
  private copies = new Map<number, { blob: Blob; upload: PartUpload }>();

  start(part: number, name: string, size: number): PartRow {
    const row: PartRow = { part, name, size, state: 'sending', local: false };
    this.rows.set(part, row);
    return row;
  }

  /** Only a matching size from the server confirms a part. */
  confirm(part: number, size: number): PartRow | undefined {
    const row = this.rows.get(part);
    if (!row || row.state !== 'sending') return row;
    if (size !== row.size) {
      row.state = 'unclear';
      row.local = true;
      return row;
    }
    row.state = 'confirmed';
    this.copies.delete(part);
    return row;
  }

  /** Keep the bytes and the exact request so the user can send them again. */
  keep(part: number, blob: Blob, upload: PartUpload): void {
    const row = this.rows.get(part);
    if (!row) return;
    row.local = true;
    this.copies.set(part, { blob, upload });
  }

  kept(part: number): { blob: Blob; upload: PartUpload } | undefined {
    return this.copies.get(part);
  }

  /** A resend is only possible for an unclear or refused part still in the tab. */
  retry(part: number): boolean {
    const row = this.rows.get(part);
    if (!row || !this.copies.has(part)) return false;
    if (row.state !== 'unclear' && row.state !== 'rejected') return false;
    row.state = 'sending';
    return true;
  }

  /** No usable answer (timeout, network error, unreadable reply). */
  unclear(part: number): PartRow | undefined {
    const row = this.rows.get(part);
    if (row && row.state === 'sending') {
      row.state = 'unclear';
      row.local = true;
    }
    return row;
  }

  /** The server answered and refused the part. */
  reject(part: number): PartRow | undefined {
    const row = this.rows.get(part);
    if (row && row.state === 'sending') {
      row.state = 'rejected';
      row.local = true;
    }
    return row;
  }

  list(): PartRow[] {
    return [...this.rows.values()].sort((a, b) => a.part - b.part);
  }

  summary(): { total: number; confirmed: number; unclear: number; rejected: number } {
    const out = { total: this.rows.size, confirmed: 0, unclear: 0, rejected: 0 };
    for (const row of this.rows.values()) {
      if (row.state === 'confirmed') out.confirmed++;
      else if (row.state === 'unclear') out.unclear++;
      else if (row.state === 'rejected') out.rejected++;
    }
    return out;
  }

  reset(): void {
    this.rows.clear();
    this.copies.clear();
  }
}
