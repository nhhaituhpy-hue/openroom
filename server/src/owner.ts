import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { readPrivate, writePrivate } from './privateFile.js';
import { store } from './store.js';

// Single server, persistent DATA_DIR. Neither a visit nor a restart renews setup.
export function setupDeadline(dir: string, env: NodeJS.ProcessEnv, now: number): number {
  const file = path.join(dir, 'first-run.json');
  const reset = env.SETUP_RESET_ID || '';
  const minutes = Number(env.SETUP_WINDOW_MINUTES ?? 15);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) return 0;
  const bytes = readPrivate(file);
  if (bytes) {
    const old = JSON.parse(bytes.toString());
    if (!Number.isSafeInteger(old.start) || !Number.isSafeInteger(old.end) || !Array.isArray(old.resets)) return 0;
    if (!reset || old.resets.includes(reset)) return now < old.start ? 0 : old.end;
    old.resets.push(reset);
    const end = now + minutes * 60000;
    writePrivate(file, JSON.stringify({ start: now, end, resets: old.resets }));
    return end;
  }
  const end = now + minutes * 60000;
  writePrivate(file, JSON.stringify({ start: now, end, resets: reset ? [reset] : [] }));
  return end;
}

const deadline = store.data.admin.configured ? 0 : setupDeadline(config.dataDir, process.env, Date.now());
export function setupOpen(): boolean {
  return !store.data.admin.configured && !store.data.admin.passwordHash &&
    (!process.env.SETUP_LOCKED || process.env.SETUP_LOCKED === '0') && Date.now() < deadline;
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (err, key) => err ? reject(err) : resolve(key));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [, salt, expected] = hash.split(':');
  const key = await derive(password, Buffer.from(salt, 'hex'));
  return timingSafeEqual(key, Buffer.from(expected, 'hex'));
}

// One expensive derivation at a time, independent of proxy headers. Successful
// sign-ins do not deplete the shared failure budget or forgive earlier failures.
let busy = false;
let attempts: number[] = [];
export async function passwordWork<T>(task: () => Promise<T>): Promise<T | undefined> {
  const now = Date.now();
  attempts = attempts.filter(time => now - time < 60000);
  if (busy || attempts.length >= 8) return;
  attempts.push(now);
  busy = true;
  try {
    const result = await task();
    if (result) attempts.pop(); // Only this call can hold the slot.
    return result;
  } finally { busy = false; }
}
