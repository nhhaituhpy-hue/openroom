// Local queue for recording parts the server never confirmed. Off by default;
// a host turns it on for one browser. Parts belong to the account that
// recorded them, expire after seven days, and the oldest go first when the
// 500 MB budget is full. Nothing here sends anything on its own.
export const QUEUE_MAX_BYTES = 500 * 1024 * 1024;
export const QUEUE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const QUEUE_SETTING = 'openroom:rec-queue';

export interface QueuedPart {
  key: string;
  owner: string;
  part: number;
  name: string;
  size: number;
  savedAt: number;
  url: string;
  meta: string;
}

export interface QueueStore {
  put(item: QueuedPart, blob: Blob): Promise<void>;
  get(key: string): Promise<{ item: QueuedPart; blob: Blob } | undefined>;
  list(): Promise<QueuedPart[]>;
  delete(key: string): Promise<void>;
}

export const queueEnabled = (value: string | null): boolean => value === 'on';

export function partKey(owner: string, section: string, part: number): string {
  return `${owner}|${section}|${part}`;
}

// Which stored parts must go before `incoming` can be kept, and whether it fits.
export function planStore(items: QueuedPart[], incomingSize: number, now = Date.now(),
  maxBytes = QUEUE_MAX_BYTES, maxAge = QUEUE_MAX_AGE_MS): { keys: string[]; accept: boolean } {
  const dead = items.filter((i) => now - i.savedAt >= maxAge);
  const alive = items.filter((i) => now - i.savedAt < maxAge).sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key));
  if (incomingSize > maxBytes) return { keys: [...dead, ...alive].map((i) => i.key), accept: false };
  let total = alive.reduce((n, i) => n + i.size, 0);
  const keys = dead.map((i) => i.key);
  for (const item of alive) {
    if (total + incomingSize <= maxBytes) break;
    keys.push(item.key);
    total -= item.size;
  }
  return { keys, accept: true };
}

export class LocalQueue {
  private store: QueueStore;
  private owner: () => string | undefined;
  constructor(store: QueueStore, owner: () => string | undefined) {
    this.store = store;
    this.owner = owner;
  }

  private async owned(): Promise<QueuedPart[]> {
    const owner = this.owner();
    if (!owner) return [];
    return (await this.store.list()).filter((i) => i.owner === owner);
  }

  // Parts of the signed-in account that are still within their seven days.
  async list(now = Date.now()): Promise<QueuedPart[]> {
    return (await this.owned()).filter((i) => now - i.savedAt < QUEUE_MAX_AGE_MS).sort((a, b) => a.part - b.part);
  }

  async save(item: QueuedPart, blob: Blob, now = Date.now()): Promise<boolean> {
    if (!this.owner() || item.owner !== this.owner()) return false;
    if (blob.size !== item.size) return false;
    const plan = planStore(await this.store.list(), blob.size, now);
    for (const key of plan.keys) await this.store.delete(key);
    if (!plan.accept) return false;
    await this.store.put(item, blob);
    return true;
  }

  // Only the owning account may read a kept part back.
  async take(key: string): Promise<{ item: QueuedPart; blob: Blob } | undefined> {
    const found = await this.store.get(key);
    return found && found.item.owner === this.owner() ? found : undefined;
  }

  async remove(key: string, now = Date.now()): Promise<void> {
    const found = await this.store.get(key);
    if (found && found.item.owner === this.owner()) await this.store.delete(key);
    await this.prune(now);
  }

  async clear(): Promise<void> {
    for (const item of await this.owned()) await this.store.delete(item.key);
  }

  // Expired parts of this account are dropped on every visit.
  async prune(now = Date.now()): Promise<void> {
    for (const item of await this.owned()) {
      if (now - item.savedAt >= QUEUE_MAX_AGE_MS) await this.store.delete(item.key);
    }
  }
}

// Browser storage: one IndexedDB database, one object store keyed by part.
export class IdbQueueStore implements QueueStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      this.db = new Promise((resolve, reject) => {
        const request = indexedDB.open('openroom-recording-queue', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('parts')) request.result.createObjectStore('parts', { keyPath: 'key' });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('parts', mode);
      const request = work(tx.objectStore('parts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async put(item: QueuedPart, blob: Blob): Promise<void> {
    await this.run('readwrite', (store) => store.put({ ...item, blob }));
  }

  async get(key: string): Promise<{ item: QueuedPart; blob: Blob } | undefined> {
    const row = await this.run('readonly', (store) => store.get(key)) as (QueuedPart & { blob: Blob }) | undefined;
    if (!row) return undefined;
    const { blob, ...item } = row;
    return { item, blob };
  }

  async list(): Promise<QueuedPart[]> {
    const rows = await this.run('readonly', (store) => store.getAll()) as (QueuedPart & { blob: Blob })[];
    return rows.map(({ blob: _blob, ...item }) => item);
  }

  async delete(key: string): Promise<void> {
    await this.run('readwrite', (store) => store.delete(key));
  }
}
