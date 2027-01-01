import { store, type RecordingRecord } from './store.js';

// A part is the same part only for the same recorder, room, session and part
// number. Legacy rows without an identity never take part in matching.
export interface PartIdentity {
  recorder: string;
  roomId: string;
  section: string;
  part: number;
}

export function partIdentity(recorder: string, fields: { sessionId?: string; part?: number }): PartIdentity | undefined {
  if (!fields.sessionId || !fields.part) return undefined;
  const cut = fields.sessionId.indexOf(':');
  if (cut < 1) return undefined;
  return { recorder, roomId: fields.sessionId.slice(0, cut), section: fields.sessionId.slice(cut + 1), part: fields.part };
}

export function partKey(part: PartIdentity): string {
  return `${part.recorder}\u0000${part.roomId}\u0000${part.section}\u0000${part.part}`;
}

export function storedPart(part: PartIdentity): RecordingRecord | undefined {
  const sessionId = `${part.roomId}:${part.section}`;
  for (const record of Object.values(store.data.recordings)) {
    if (record.recorder !== part.recorder || record.sessionId !== sessionId || record.part !== part.part) continue;
    if (typeof record.sha256 !== 'string' || !record.sha256) continue;
    return record;
  }
  return undefined;
}

export function compareContent(existing: RecordingRecord, sha256: string, size: number) {
  return existing.sha256 === sha256 && existing.size === size
    ? { kind: 'same' as const, id: existing.id, size: existing.size }
    : { kind: 'conflict' as const, id: existing.id };
}

const queues = new Map<string, Promise<void>>();

// One upload per part at a time: a simultaneous caller waits, then re-checks.
export function withPartLock<T>(key: string, work: () => T | Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const result = previous.then(work, work);
  const tail = result.then(() => undefined, () => undefined);
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return result;
}
