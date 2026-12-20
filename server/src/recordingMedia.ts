import type { ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { store, type RecordingRecord } from './store.js';

export function auditMedia(email: string, recordingId: string) {
  store.data.downloads.push({ts:Date.now(), email, recordingId});
  try { store.save(); } catch (error) { store.data.downloads.pop(); throw error; }
}

// The caller supplies an authorized registry entry, never a browser-provided
// Drive file ID or URL. Provider responses and credentials remain server-side.
export async function serveDriveMedia(res: ServerResponse, record: RecordingRecord, email: string,
  current: () => boolean, access: () => Promise<string>): Promise<boolean> {
  const {driveId,id,size} = record;
  if (!driveId || !/^[a-zA-Z0-9_-]{1,256}$/.test(driveId) || !Number.isSafeInteger(size) || size <= 0) return false;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  res.once('close',cancel);
  try {
    const token = await access();
    if (!current() || res.destroyed) return false;
    const url = `https://www.googleapis.com/drive/v3/files/${driveId}?supportsAllDrives=true`;
    const headers = {authorization:`Bearer ${token}`};
    const info = await fetch(url+'&fields=id,size,trashed,capabilities(canDownload)',{
      headers,redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]),
    });
    if (!info.ok) { await info.body?.cancel(); return false; }
    const file = await info.json() as {id:string; size:string; trashed:boolean; capabilities?:{canDownload?:boolean}};
    if (file.id !== driveId || file.trashed !== false || file.size !== String(size) ||
        file.capabilities?.canDownload !== true || !current()) return false;
    const remote = await fetch(url+'&alt=media',{headers,redirect:'error',signal:controller.signal});
    const length = remote.headers.get('content-length');
    if (remote.status !== 200 || !remote.body || (length !== null && length !== String(size)) || !current() || res.destroyed) {
      await remote.body?.cancel(); return false;
    }
    auditMedia(email,id);
    res.writeHead(200,{'content-type':'video/webm','cache-control':'no-store','x-content-type-options':'nosniff',
      'content-length':size,'content-disposition':`attachment; filename="recording-${id}.webm"`});
    let seen = 0;
    async function* chunks(body: ReadableStream<Uint8Array>) {
      const reader=body.getReader();
      try {
        while (true) {
          const {done,value}=await reader.read();
          if (done) break;
          seen += value.byteLength;
          if (seen > size || !current()) throw new Error('Drive transfer interrupted');
          yield value;
        }
        if (seen !== size) throw new Error('Incomplete Drive transfer');
      } finally { reader.releaseLock(); }
    }
    await pipeline(chunks(remote.body),res);
    return true;
  } catch {
    if (!res.headersSent && !res.destroyed) return false;
    res.destroy(); return true;
  } finally { res.off('close',cancel); cancel(); }
}
