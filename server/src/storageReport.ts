// RP-51: how much room the recording store has left, for the administrator.
// It only measures and warns: nothing is deleted here, and when a measurement
// is not possible the answer is 'unmeasured' — never a reassuring 'ok'.
import fs from 'node:fs';
import path from 'node:path';

export const STORAGE_LOW_PERCENT = 10;
export const STORAGE_CRITICAL_PERCENT = 3;
export const STORAGE_LOW_BYTES = 5 * 1024 ** 3;
export const STORAGE_CRITICAL_BYTES = 1024 ** 3;

export type StorageLevel = 'ok' | 'low' | 'critical';
export type StorageReport =
  | { ok: true; totalBytes: number; freeBytes: number; usedBytes: number; freePercent: number;
      recordingsBytes: number; recordingsFiles: number; level: StorageLevel }
  | { ok: false; reason: 'unmeasured' };

export interface StorageDeps {
  statfs?: (dir: string) => Promise<{ bsize: number; blocks: number; bavail: number }>;
  measure?: (dir: string) => { bytes: number; files: number };
}

/** Warns by percentage and by absolute headroom: a small disk can be almost
 *  empty and still be too small, a large one can be nearly full and still have
 *  room. Either rule can raise the level; neither lowers it. */
export function storageLevel(freeBytes: number, totalBytes: number): StorageLevel {
  const percent = totalBytes > 0 ? (freeBytes / totalBytes) * 100 : 0;
  if (freeBytes <= STORAGE_CRITICAL_BYTES || percent <= STORAGE_CRITICAL_PERCENT) return 'critical';
  if (freeBytes <= STORAGE_LOW_BYTES || percent <= STORAGE_LOW_PERCENT) return 'low';
  return 'ok';
}

/** Total size of the files in the recording store, read-only. A missing
 *  directory is an empty store; an unreadable one throws. */
export function measureRecordings(dir: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  const visit = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) { bytes += fs.statSync(full).size; files += 1; }
    }
  };
  if (!fs.existsSync(dir)) return { bytes, files };
  visit(dir);
  return { bytes, files };
}

/** The nearest existing directory at or above `dir`: the recordings directory
 *  may not exist yet, and the room left is the room of the filesystem it will
 *  be created on. */
export function existingDir(dir: string): string {
  let current = path.resolve(dir);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export async function storageReport(dir: string, deps: StorageDeps = {}): Promise<StorageReport> {
  const statfs = deps.statfs ?? (async (target: string) => fs.promises.statfs(target));
  const measure = deps.measure ?? measureRecordings;
  let disk: { bsize: number; blocks: number; bavail: number };
  try {
    disk = await statfs(existingDir(dir));
  } catch {
    return { ok: false, reason: 'unmeasured' };
  }
  const totalBytes = Number(disk?.bsize) * Number(disk?.blocks);
  const freeBytes = Number(disk?.bsize) * Number(disk?.bavail);
  if (!Number.isFinite(totalBytes) || !Number.isFinite(freeBytes) || totalBytes <= 0 || freeBytes < 0 || freeBytes > totalBytes) {
    return { ok: false, reason: 'unmeasured' };
  }
  let recordings: { bytes: number; files: number };
  try {
    recordings = measure(dir);
  } catch {
    return { ok: false, reason: 'unmeasured' };
  }
  const usedBytes = totalBytes - freeBytes;
  return {
    ok: true, totalBytes, freeBytes, usedBytes,
    freePercent: Math.round((freeBytes / totalBytes) * 1000) / 10,
    recordingsBytes: recordings.bytes, recordingsFiles: recordings.files,
    level: storageLevel(freeBytes, totalBytes),
  };
}
