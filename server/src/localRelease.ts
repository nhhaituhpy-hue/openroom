import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { RecordingRecord } from './store.js';

// A user-requested space reclamation must also work for older exports which
// lack a stored checksum. Check the live file, not yesterday's badge.
export async function releaseLocal(rec: RecordingRecord, path: string, access: () => Promise<string>, current: () => boolean): Promise<boolean> {
  const id = rec.driveId;
  if (!id || !/^[a-zA-Z0-9_-]{1,256}$/.test(id)) return false;
  try {
    const before = fs.lstatSync(path);
    if (before.nlink !== 1 || !before.isFile() || before.size !== rec.size || !rec.size) return false;
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(path)) hash.update(chunk);
    const token = await access();
    if (!current()) return false;
    const fields = 'id,size,trashed,sha256Checksum,parents,capabilities(canDownload)';
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?supportsAllDrives=true&fields=${fields}`,{
      headers:{authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(15000),
    });
    if (!response.ok) { await response.body?.cancel(); return false; }
    const f = await response.json() as {id:string;size:string;trashed:boolean;sha256Checksum:string;parents?:string[];capabilities?:{canDownload?:boolean}};
    if (f.id !== id || f.size !== String(before.size) || f.trashed !== false || f.capabilities?.canDownload !== true ||
        f.sha256Checksum !== hash.digest('hex') || !current() || rec.driveId !== id) return false;
    const job = rec.export;
    if (job && (job.allocatedId !== id || job.sha256 !== f.sha256Checksum || !job.folderId ||
        f.parents?.length !== 1 || f.parents[0] !== job.folderId)) return false;
    const now = fs.lstatSync(path);
    if (before.ino !== now.ino || before.ctimeMs !== now.ctimeMs || before.size !== now.size) return false;
    fs.unlinkSync(path);
    return true;
  } catch { return false; }
}
