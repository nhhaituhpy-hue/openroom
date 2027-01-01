// RP-34: document bytes live under dataDir/documents, one file per document,
// named by generated ids only (never by the uploaded name).
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { writePrivate } from './privateFile.js';

const root = () => path.join(config.dataDir, 'documents');
const fileOf = (roomId: string, id: string) => path.join(root(), `${roomId.replace(/[^a-f0-9]/gi, '')}-${id}.bin`);

export function newDocId(): string {
  return randomBytes(12).toString('hex');
}

export function saveDocBytes(roomId: string, id: string, data: Buffer): void {
  mkdirSync(root(), { recursive: true, mode: 0o700 });
  writePrivate(fileOf(roomId, id), data);
}

export function readDocBytes(roomId: string, id: string): Buffer | null {
  const file = fileOf(roomId, id);
  return existsSync(file) ? readFileSync(file) : null;
}

export function removeDocBytes(roomId: string, id: string): void {
  const file = fileOf(roomId, id);
  if (existsSync(file)) rmSync(file, { force: true });
}
