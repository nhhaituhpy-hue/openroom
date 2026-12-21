import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import { driveIdValid } from './drive.js';
import { driveAccessToken, recordingDriveBound } from './recordingStorage.js';
import { store, type RecordingRecord } from './store.js';

const MAX_SOURCE = 32 * 1024 * 1024; // recording upload limit
const BYTES_PER_MS = 32; // 16,000 mono s16le samples/second

async function localFile(record: RecordingRecord, signal: AbortSignal) {
  const {id, size} = record;
  const name = path.join(config.recordingsDir, `${id}.webm`);
  const initial = await lstat(name,{bigint:true}).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!initial) return;
  if (!initial.isFile() || initial.nlink !== 1n || !(initial.mode & 0o400n) || initial.size !== BigInt(size)) throw new Error('source');
  const file = await open(name,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const unchanged = (stat: NonNullable<typeof initial>) => stat.dev === initial.dev && stat.ino === initial.ino &&
      stat.ctimeNs === initial.ctimeNs && stat.mtimeNs === initial.mtimeNs;
    if (!unchanged(await file.stat({bigint:true}))) throw new Error('source');
    const data = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      signal.throwIfAborted();
      const {bytesRead} = await file.read(data, offset, Math.min(65536, size - offset));
      if (!bytesRead) throw new Error('source');
      offset += bytesRead;
    }
    if (!unchanged(await lstat(name,{bigint:true}))) throw new Error('source');
    return data;
  } finally { await file.close(); }
}

// The existing token accessor has its own 15 s timeout. Stop waiting on
// cancellation; never initiate the following Drive request with a stale token.
async function tokenFor(signal: AbortSignal) {
  signal.throwIfAborted();
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(new Error('timeout'));
    signal.addEventListener('abort',abort,{once:true});
  });
  try { return await Promise.race([driveAccessToken(),cancelled]); }
  finally { signal.removeEventListener('abort',abort!); }
}

// Check the actual body length even without a Content-Length. Neither media
// nor metadata is allowed to accumulate unbounded data via arrayBuffer/json.
async function driveBytes(url: string, token: string, limit: number, exact: boolean,
    signal: AbortSignal, valid: () => boolean) {
  const response = await fetch(url,{headers:{authorization:`Bearer ${token}`},redirect:'error',signal});
  const length = response.headers.get('content-length');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('source');
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort',cancel,{once:true});
  try {
    signal.throwIfAborted();
    if (!valid() || response.status !== 200 || (length !== null && (exact ? length !== String(limit) : Number(length) > limit))) {
      throw new Error('source');
    }
    const data = Buffer.allocUnsafe(limit);
    let seen = 0;
    let recheck = 1024 * 1024;
    while (true) {
      const {done,value} = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (seen >= recheck) {
        if (!valid()) throw new Error('source');
        recheck = seen + 1024 * 1024; // avoid reopening the Drive vault on every small chunk
      }
      if (seen + value.byteLength > limit) throw new Error('source');
      data.set(value,seen);
      seen += value.byteLength;
    }
    if (exact && seen !== limit) throw new Error('source');
    return data.subarray(0,seen);
  } finally {
    signal.removeEventListener('abort',cancel);
    cancel();
    reader.releaseLock();
  }
}

async function driveFile(record: RecordingRecord, current: () => boolean, signal: AbortSignal, guardDrive: () => void) {
  const {driveId, size, export:job} = record;
  if (!driveIdValid(driveId) || job?.state !== 'verified' || job.allocatedId !== driveId || !driveIdValid(job.folderId) ||
      !job.destination || !/^[0-9a-f]{64}$/.test(job.sha256)) throw new Error('source');
  const {destination, folderId, sha256} = job;
  // Recheck the job after local lookup, before each request, and during transfer.
  const valid = () => {
    signal.throwIfAborted();
    guardDrive();
    return current() && record.driveId === driveId && record.export === job && job.state === 'verified' &&
      job.allocatedId === driveId && job.folderId === folderId && job.sha256 === sha256 && job.destination === destination &&
      recordingDriveBound(record);
  };
  if (!valid()) throw new Error('source');
  const token = await tokenFor(signal);
  if (!valid()) throw new Error('source');
  const url = `https://www.googleapis.com/drive/v3/files/${driveId}?supportsAllDrives=true`;
  const fields = 'id,size,sha256Checksum,parents,trashed,capabilities(canDownload)';
  const info = await driveBytes(`${url}&fields=${fields}`,token,16 * 1024,false,signal,valid);
  const file = JSON.parse(info.toString('utf8'));
  if (file.id !== driveId || file.size !== String(size) || file.trashed !== false || file.sha256Checksum !== sha256 ||
      file.capabilities?.canDownload !== true || !Array.isArray(file.parents) || file.parents.length !== 1 ||
      file.parents[0] !== folderId || !valid()) throw new Error('source');
  const data = await driveBytes(`${url}&alt=media`,token,size,true,signal,valid);
  return {data,valid};
}

// Fixed argv, no inherited credentials, file paths or URLs. Limit total address
// space and CPU separately from the per-allocation and wall-clock limits.
function decode(input: Buffer, maxBuffer: number, signal: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/prlimit', [
      '--as=1073741824','--cpu=30','--core=0','--','ffmpeg',
      '-nostdin','-loglevel','quiet','-xerror','-max_alloc','16777216','-filter_threads','1',
      '-threads','1','-protocol_whitelist','pipe','-max_streams','8','-probesize','4194304',
      '-analyzeduration','2000000','-codec_whitelist','opus,vorbis','-f','matroska','-vn','-sn','-dn','-i','pipe:0',
      '-map','0:a:0','-vn','-sn','-dn','-threads','1','-ac','1','-ar','16000','-c:a','pcm_s16le','-f','s16le','pipe:1',
    ], { env:{PATH:process.env.PATH}, killSignal:'SIGKILL', encoding:'buffer', maxBuffer },
    (error, pcm) => {
      signal.removeEventListener('abort',kill);
      if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') reject(new Error('duration'));
      else if (error || !pcm.length || pcm.length % 2) reject(new Error('audio'));
      else resolve(pcm);
    });
    // Node 22 execFile does not forward killSignal to spawn on abort.
    const kill = () => { child.kill('SIGKILL'); };
    signal.addEventListener('abort',kill,{once:true});
    if (signal.aborted) kill();
    child.stdin?.on('error',kill).end(input);
  });
}

// The caller authorizes access and supplies the actual server registry entry.
export async function extractAudio(record: RecordingRecord, remainingMs: number, signal: AbortSignal, guardDrive: () => void):
    Promise<{audio: Uint8Array, durationMs: number}> {
  const stop = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
  if (stop.aborted) throw new Error('timeout');
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) throw new Error('duration');
  const maxBuffer = Math.floor(Math.min(remainingMs,600_000) * BYTES_PER_MS);
  if (!record || typeof record.id !== 'string') throw new Error('source');
  const {id, size, export:job} = record;
  const current = () => store.data.recordings[id] === record && record.id === id && record.size === size &&
    record.export?.sha256 === job?.sha256;
  let valid = current;
  let data: Buffer;
  try {
    if (!/^[a-f0-9]{16}$/.test(id) || !current() || !Number.isSafeInteger(size) || size < 1 || size > MAX_SOURCE) {
      throw new Error('source');
    }
    const local = await localFile(record,stop);
    if (local) data = local;
    else ({data,valid} = await driveFile(record,current,stop,guardDrive));
    if (!valid() || (job && createHash('sha256').update(data).digest('hex') !== job.sha256)) throw new Error('source');
    stop.throwIfAborted();
  } catch (error) {
    const timedOut = stop.aborted || (error instanceof Error && error.name === 'TimeoutError');
    throw new Error(timedOut ? 'timeout' : 'source');
  }
  const audio = await decode(data,maxBuffer,stop).catch(error => {
    throw new Error(stop.aborted ? 'timeout' : error.message === 'duration' ? 'duration' : 'audio');
  });
  if (stop.aborted) throw new Error('timeout');
  if (!valid()) throw new Error('source');
  return {audio, durationMs:audio.length / BYTES_PER_MS};
}
