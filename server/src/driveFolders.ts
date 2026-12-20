import { oauthAccess } from './drive.js';
import { effectiveDrive, saveDriveRoot, type DriveRoot } from './driveVault.js';

const url = 'https://www.googleapis.com/drive/v3/files';
const folderMime = 'application/vnd.google-apps.folder';
const fields = 'id,name,mimeType,trashed,capabilities(canAddChildren),appProperties,parents';
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(id);
const validName = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 100 &&
  !/[\p{Cc}\/\\\u2028\u2029]/u.test(v) && !/^\.{1,2}$/.test(v.trim());
export class FolderError extends Error {}

type Entry = { id: string; name: string; mimeType: string; trashed: boolean;
  capabilities?: { canAddChildren?: boolean }; appProperties?: { openroom?: string }; parents?: string[] };
function writable(f: Entry): boolean {
  return validId(f?.id) && typeof f.name === 'string' && !!f.name && f.mimeType === folderMime &&
    f.trashed === false && f.capabilities?.canAddChildren === true;
}
// Drive resolves the root alias to an account-specific ID. For actual
// date/room IDs insist on the exact parent in both search and create replies.
function under(f: Entry, parent: string) {
  return parent === 'root' || (Array.isArray(f.parents) && f.parents.length === 1 && f.parents[0] === parent);
}
const project = ({id, name}: Entry): DriveRoot => ({id, name});

type Guard = () => void;
async function access(check: Guard) {
  check();
  const d = effectiveDrive();
  if (!d.refresh) throw new FolderError('drive-unavailable');
  const token = await oauthAccess(d.refresh, d.clientId, d.clientSecret);
  check();
  return token;
}

async function request(token: string, check: Guard, query: Record<string,string>, id = '', body?: object) {
  check();
  const params = new URLSearchParams({supportsAllDrives:'true', ...query});
  const r = await fetch(`${url}${id ? '/' + id : ''}?${params}`, {
    headers: {authorization: `Bearer ${token}`, 'content-type':'application/json'},
    ...(body && {method:'POST', body:JSON.stringify(body)}), redirect:'error', signal:AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new FolderError(r.status === 404 || r.status === 403 ? 'folder-unavailable' : 'drive-unavailable');
  const data = await r.json();
  check();
  return data;
}

async function list(token: string, check: Guard, where: string, pageToken?: string) {
  const page = await request(token, check, {
    q: `trashed = false and mimeType = '${folderMime}'${where}`,
    spaces:'drive', includeItemsFromAllDrives:'true', orderBy:'name_natural', pageSize:'100',
    fields:`incompleteSearch,nextPageToken,files(${fields})`, ...(pageToken && {pageToken}),
  }) as { files: Entry[]; nextPageToken?: string; incompleteSearch?: boolean };
  if (page.incompleteSearch || !Array.isArray(page.files)) throw new FolderError('drive-unavailable');
  return page;
}
export async function listFolders(check: Guard, pageToken: string) {
  if (pageToken.length > 4096) throw new FolderError('folder-unavailable');
  const page = await list(await access(check), check, '', pageToken);
  return {folders: page.files.filter(writable).map(project), nextPageToken:page.nextPageToken};
}

async function get(token: string, check: Guard, id: string) {
  if (!validId(id) || id === 'root') throw new FolderError('invalid-folder-id');
  const file = await request(token, check, {fields}, id) as Entry;
  if (!writable(file) || file.id !== id) throw new FolderError('folder-unavailable');
  return project(file);
}

// Search only application-created folders under this parent. An arbitrary
// same-name folder may have unrelated sharing settings. Never adopt it silently.
async function ensure(token: string, check: Guard, parent: string, name: string, kind: string) {
  if (!validId(parent)) throw new FolderError('invalid-folder-id');
  const literal = name.replace(/[\\']/g, c => '\\' + c);
  const where = ` and '${parent}' in parents and name = '${literal}' and appProperties has { key='openroom' and value='${kind}' }`;
  let next: string | undefined;
  for (let i=0; i<20; i++) {
    const page = await list(token, check, where, next);
    const match = page.files.find(f => f.name === name && f.appProperties?.openroom === kind);
    if (match) {
      if (!writable(match) || !under(match,parent)) throw new FolderError('folder-unavailable');
      return project(match);
    }
    next = page.nextPageToken;
    if (!next) break;
  }
  if (next) throw new FolderError('drive-unavailable');
  return createFolder(token, check, parent, name, kind);
}

async function createFolder(token: string, check: Guard, parent: string, name: string, kind: string) {
  const created = await request(token, check, {fields}, '', {
    name, mimeType:folderMime, parents:[parent], appProperties:{openroom:kind},
  }) as Entry;
  if (!writable(created) || !under(created,parent)) throw new FolderError('folder-unavailable');
  return project(created);
}

// Serialize lookup/create on the single writer, not the file uploads themselves.
let tail = Promise.resolve();
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const result = tail.then(task);
  tail = result.then(() => {}, () => {});
  return result;
}

export function changeRoot(input: {mode?: unknown; id?: unknown; name?: unknown}, check: Guard, changed: () => void) {
  return serialized(async () => {
    const {mode, id, name} = input;
    if (mode === 'existing' && !validId(id)) throw new FolderError('invalid-folder-id');
    if (mode === 'create' && !validName(name)) throw new FolderError('invalid-folder-name');
    if (mode !== 'existing' && mode !== 'create' && mode !== 'default') throw new FolderError('invalid-folder-id');
    const token = await access(check);
    const root = mode === 'existing' ? await get(token, check, id as string) :
      mode === 'create' ? await createFolder(token, check, 'root', (name as string).trim(), 'custom') :
      await ensure(token, check, 'root', 'OpenRoom', 'root');
    check();
    saveDriveRoot(root);
    changed();
  });
}

export function recordingDay(day: string | null, receivedAt: number) {
  // New clients send the start day of each part in the recording browser's
  // timezone, not the day of a later Drive export. Older clients use UTC.
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const value = new Date(`${day}T00:00:00Z`);
    if (Number.isFinite(value.getTime()) && value.toISOString().slice(0,10) === day) return day;
  }
  return new Date(receivedAt).toISOString().slice(0,10);
}

export function recordingFolder(room: string, day: string, check: Guard, initialized: () => void) {
  return serialized(async () => {
    const token = await access(check);
    const root = effectiveDrive().root;
    const destination = root ? await get(token, check, root.id) : await ensure(token, check, 'root', 'OpenRoom', 'root');
    check();
    if (!root) {
      saveDriveRoot(destination, true);
      initialized();
    }
    const date = await ensure(token, check, destination.id, day, 'day');
    const label = room.replace(/[\p{Cc}\u2028\u2029]/gu,' ').replace(/[\/\\]/g,'∕').trim();
    const folder = await ensure(token, check, date.id, label && !/^\.{1,2}$/.test(label) ? label : 'Recording', 'room');
    return {token, folder};
  });
}
