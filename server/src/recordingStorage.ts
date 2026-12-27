import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.js';
import { allocateDriveId, driveIdValid, driveMetadata, multipartUpload, oauthAccess, serviceAccess } from './drive.js';
import { recordingFolder } from './driveFolders.js';
import { effectiveDrive } from './driveVault.js';
import { store, type RecordingRecord } from './store.js';

const filePath = (id: string) => path.join(config.recordingsDir, `${id}.webm`);
const serviceFolder = (d: ReturnType<typeof effectiveDrive>) => d.source === 'portal' ? d.folderId : store.data.admin.driveFolderId;

// Distinct from the browser revision: survives restart and automatic root
// initialization, but not a new grant, service identity or explicit edit.
function destination() {
  try {
    const d = effectiveDrive();
    if (d.refresh && d.destination) return `${d.source}:oauth:${d.destination}`;
    if (d.serviceAccount && driveIdValid(serviceFolder(d))) {
      const key = d.destination ?? createHash('sha256').update(d.serviceAccount).digest('hex');
      return `${d.source}:service:${key}:${serviceFolder(d)}:${store.data.admin.driveFolderRevision ?? ''}`;
    }
  } catch { /* Locked vault. */ }
}

function bound(record: RecordingRecord) {
  return store.data.recordings[record.id] === record && !!record.export?.destination && record.export.destination === destination();
}

// Existing Drive copies remain readable when policy disables new exports.
export { bound as recordingDriveBound };

const active = new Set<string>();
function permitted(record: RecordingRecord) {
  return store.data.storage?.policy.mode !== 'server' && bound(record);
}

export function listRecordings() {
  const target = destination();
  const recordings = Object.values(store.data.recordings).sort((a,b) => b.uploadedAt - a.uploadedAt)
    .map(record => recordingStatus(record, target ?? ''));
  return {recordings, driveConnected:!!target};
}

export function recordingStatus(record: RecordingRecord, target = destination()) {
  const {id, roomName, fileName, uploadedAt, size, driveId, export:job} = record;
  const local = fs.existsSync(filePath(id));
  let sync = job?.state ?? (driveId ? 'unverified' : 'server');
  if (active.has(id)) sync = 'pending';
  const current = !!target && job?.destination === target;
  if (job && sync !== 'verified' && (!local || !current || store.data.storage?.policy.mode === 'server')) sync = 'blocked';
  const retryable = !!job && (sync === 'failed' || sync === 'unverified') && !active.has(id);
  return {id, roomName, fileName, uploadedAt, size, driveId, local, sync, retryable,
    sessionId:record.sessionId, part:record.part, startedAt:record.startedAt, durationMs:record.durationMs,
    driveFolderId:job?.folderId, verifiedAt:job?.verifiedAt,
    cleanupAt:local && current && cleanupPolicy(record) ? job?.cleanupAt : undefined};
}

export async function driveAccessToken(): Promise<string> {
  const d = effectiveDrive();
  if (d.refresh) return oauthAccess(d.refresh, d.clientId, d.clientSecret);
  if (d.serviceAccount && serviceFolder(d)) return serviceAccess(d.serviceAccount);
  throw new Error('drive-unavailable');
}

// Refuse symlinks, non-regular files and replacements during hashing/GET.
function localVersion(id: string, size: number) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('invalid-recording');
  const stat = fs.lstatSync(filePath(id),{bigint:true});
  if (!stat.isFile() || stat.nlink !== 1n || stat.size !== BigInt(size)) throw new Error('invalid-local-file');
  return `${stat.dev}:${stat.ino}:${stat.ctimeNs}:${stat.mtimeNs}`;
}

async function hashLocal({id, size, export:job}: RecordingRecord) {
  const version = localVersion(id,size);
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of fs.createReadStream(filePath(id))) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  if (bytes !== size || hash.digest('hex') !== job?.sha256 || localVersion(id,size) !== version) {
    throw new Error('local-changed');
  }
  return version;
}

async function matches(record: RecordingRecord, token: string) {
  const {id, driveId, size, export:job} = record;
  if (!driveId || job?.allocatedId !== driveId || !driveIdValid(job.folderId) || !Number.isSafeInteger(size) || size <= 0) return false;
  const version = await hashLocal(record);
  const f = await driveMetadata(token, driveId);
  return localVersion(id,size) === version && !!f && f.id === driveId && f.trashed === false && f.capabilities?.canDownload === true &&
    f.size === String(size) && f.sha256Checksum === job.sha256 &&
    Array.isArray(f.parents) && f.parents.length === 1 && f.parents[0] === job.folderId;
}

export async function verifyDriveCopy(record: RecordingRecord): Promise<boolean> {
  try { return bound(record) && await matches(record, await driveAccessToken()) && bound(record); }
  catch { return false; }
}

// Commit job transitions before any following side effect. Never let a failed
// snapshot become durable later as part of an unrelated config change.
function commit(record: RecordingRecord, changes: Partial<NonNullable<RecordingRecord['export']>>, driveId = record.driveId) {
  if (store.data.recordings[record.id] !== record || !record.export) throw new Error('missing-record');
  const previous = {export:record.export, driveId:record.driveId};
  record.export = {...record.export,...changes};
  record.driveId = driveId;
  try { store.save(); }
  catch (error) { Object.assign(record,previous); throw error; }
}

// writePrivate fsyncs the file; also flush its rename before irreversible
// actions (creating the remote file, or unlinking our local copy).
function flushStoreDirectory() {
  const fd = fs.openSync(config.dataDir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// Persist a provider-issued ID before POST. After a crash or lost reply,
// reconcile it first. Even if a 404 races an in-progress POST, Drive rejects
// a second create with the same ID. Never replace a confirmed file.
async function upload(record: RecordingRecord, check: () => void, initialized: () => void) {
  const job = record.export!;
  if (!/^[a-f0-9]{64}$/.test(job.sha256) || !/^\d{4}-\d{2}-\d{2}$/.test(job.day) ||
      (record.driveId && record.driveId !== job.allocatedId) || (job.verifiedAt && !record.driveId) ||
      (!!job.allocatedId !== !!job.folderId)) throw new Error('incomplete-record');
  const d = effectiveDrive();
  let token: string;
  if (job.allocatedId) {
    token = await driveAccessToken();
    check();
    if (record.driveId) return token;
    const existing = await driveMetadata(token,job.allocatedId);
    check();
    if (existing) {
      if (existing.id !== job.allocatedId) throw new Error('wrong-id');
      commit(record,{},job.allocatedId);
      return token;
    }
  }
  const version = await hashLocal(record);
  check();
  const parent = d.refresh ? await recordingFolder(record.roomName,job.day,check,initialized) :
    {token:await driveAccessToken(), folder:{id:serviceFolder(d)}};
  check();
  token = parent.token;
  const folderId = parent.folder.id;
  if (!driveIdValid(folderId) || (job.allocatedId && folderId !== job.folderId)) throw new Error('wrong-folder');
  const allocatedId = job.allocatedId ?? await allocateDriveId(token);
  check();
  commit(record,{folderId,allocatedId});
  flushStoreDirectory();
  if (version !== localVersion(record.id,record.size)) throw new Error('local-changed');
  const result = await multipartUpload(filePath(record.id),record.fileName,token,folderId,allocatedId);
  if (!result.ok || result.fileId !== allocatedId) throw new Error('upload-failed');
  commit(record,{},allocatedId);
  return token;
}

// Cleanup is opt-in per new part. Changing policy (even away and back)
// permanently cancels the previous revision's automatic deletions.
function cleanupPolicy(record: RecordingRecord) {
  const saved = store.data.storage;
  const job = record.export;
  if (!saved || !job || saved.revision !== job.cleanupRevision) return;
  if (saved.policy.mode === 'drive') return saved.policy;
  if (saved.policy.mode !== 'temporary') return;
  if (job.cleanupAt !== undefined || job.verifiedAt !== undefined) {
    if (!job.verifiedAt || !Number.isSafeInteger(job.verifiedAt) || job.verifiedAt < record.uploadedAt ||
        job.cleanupAt !== job.verifiedAt + saved.policy.days * 86_400_000) return;
  }
  return saved.policy;
}

async function run(record: RecordingRecord, initialized: () => void) {
  if (active.has(record.id)) return;
  active.add(record.id);
  const check = () => {
    if (!permitted(record)) throw new Error('blocked');
  };
  try {
    check();
    const token = await upload(record,check,initialized);
    check();
    const version = localVersion(record.id,record.size);
    if (!await matches(record,token)) throw new Error('unverified');
    check();
    const policy = cleanupPolicy(record);
    // Temporary retention runs from the first successful verification,
    // never from upload time or a failed verification attempt.
    const verifiedAt = record.export?.verifiedAt ?? Date.now();
    const cleanupAt = policy?.mode === 'temporary' ?
      record.export?.cleanupAt ?? verifiedAt + policy.days * 86_400_000 : undefined;
    commit(record,{state:'verified',verifiedAt,cleanupAt,nextAttempt:undefined,attempts:0});
    if (policy && cleanupPolicy(record) === policy && bound(record) &&
        (policy.mode === 'drive' || (cleanupAt !== undefined && cleanupAt <= Date.now()))) {
      flushStoreDirectory();
      if (version !== localVersion(record.id,record.size)) throw new Error('local-changed');
      fs.unlinkSync(filePath(record.id));
    }
  } catch {
    const attempts = Math.min(10, (record.export?.attempts ?? 0) + 1);
    const nextAttempt = Date.now() + Math.min(6 * 3600_000, 60_000 * 2 ** (attempts - 1));
    const state = !permitted(record) ? 'blocked' : record.driveId ? 'unverified' : 'failed';
    try { commit(record,{state,attempts,nextAttempt}); }
    catch { /* The last durable state remains authoritative. */ }
  } finally { active.delete(record.id); }
}

export function retryRecording(record: RecordingRecord, initialized: () => void) {
  if (!recordingStatus(record).retryable) return false;
  commit(record,{state:'pending',nextAttempt:undefined});
  void run(record,initialized);
  return true;
}

// Freeze the export intent before reading the browser's body. A later
// selection can veto export/cleanup, never opt an existing upload into it.
export function recordingIntent() {
  const saved = store.data.storage;
  if (saved?.policy.mode === 'server') return;
  const target = destination();
  if (!target && !saved) return;
  return { destination:target ?? '',
    cleanupRevision:saved && ['drive','temporary'].includes(saved.policy.mode) ? saved.revision : undefined };
}

export function saveRecording(record: RecordingRecord, day: string, sha256: string, intent: ReturnType<typeof recordingIntent>, initialized: () => void) {
  record.sha256 = sha256;
  if (intent) record.export = { ...intent, day, sha256,
    state:intent.destination === destination() && store.data.storage?.policy.mode !== 'server' ? 'pending' : 'blocked' };
  store.data.recordings[record.id] = record;
  try { store.save(); }
  catch (error) { delete store.data.recordings[record.id]; throw error; }
  if (record.export?.state === 'pending') void run(record,initialized);
}

// Single writer. The durable record is the queue, not a second jobs file.
// A pending job with no active worker was interrupted before completion.
export async function sweepRecordings(initialized: () => void = () => {}) {
  for (const record of Object.values(store.data.recordings)) {
    const job = record.export;
    if (!job || active.has(record.id) || job.state === 'blocked' || (job.nextAttempt ?? 0) > Date.now()) continue;
    if (job.state === 'verified') {
      const policy = cleanupPolicy(record);
      if (!policy || (policy.mode === 'temporary' && !(job.cleanupAt && job.cleanupAt <= Date.now()))) continue;
    }
    if (!fs.existsSync(filePath(record.id)) || !permitted(record)) continue;
    await run(record,initialized);
  }
}
