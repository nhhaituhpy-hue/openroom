const permissions = ['rooms:read', 'rooms:write', 'invites:write', 'schedule:publish'] as const;
type Scope = typeof permissions[number];
type Draft = { name: string; scopes: Scope[]; expiresAt: number };
export type Invalid = 'invalid-name' | 'invalid-scopes' | 'invalid-expiry';

function validScopes(scopes: string[]): scopes is Scope[] {
  return Array.isArray(scopes) && scopes.length > 0 && new Set(scopes).size === scopes.length &&
    (!scopes.includes('schedule:publish') || scopes.includes('rooms:write')) &&
    scopes.every(s => permissions.some(p => s === p));
}

const timestamp = (ms: number) => Number.isSafeInteger(ms) && Number.isFinite(new Date(ms).getTime());

export function keyDraft(raw: string, scopes: string[], days: string, now = Date.now()): Draft | Invalid {
  const name = raw.trim();
  if (!name || name.length > 64 || /\p{Cc}/u.test(raw)) return 'invalid-name';
  if (!validScopes(scopes)) return 'invalid-scopes';
  if (!/^\d+$/.test(days) || Number(days) < 1 || Number(days) > 365) return 'invalid-expiry';
  return { name, scopes, expiresAt: now + Number(days) * 86_400_000 };
}

export type PublicKey = Draft & {
  id: string; createdAt: number; lastUsedAt: number | null; revokedAt: number | null;
};
type Audit = { at: number; keyId: string; action: string; result: string; roomId?: string };
export type KeyList = { keys: PublicKey[]; audit: Audit[] };

async function request(method: 'GET' | 'POST' | 'DELETE', path = '', body?: Draft | Record<string, never>) {
  const response = await fetch('/api/admin/keys' + path, {
    method, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'X-OpenRoom': '1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || data?.ok !== true) throw data?.error ?? new Error();
  return data;
}

function keyPath(id: string): string {
  if (typeof id !== 'string' || !id || id === '.' || id === '..') throw new Error();
  return '/' + encodeURIComponent(id);
}

function publicKey({ id, name, scopes, createdAt, expiresAt, lastUsedAt, revokedAt }: PublicKey): PublicKey {
  keyPath(id);
  if (typeof name !== 'string' || !validScopes(scopes) || !timestamp(createdAt) ||
      !timestamp(expiresAt) || (lastUsedAt !== null && !timestamp(lastUsedAt)) ||
      (revokedAt !== null && !timestamp(revokedAt))) throw new Error();
  return { id, name, scopes, createdAt, expiresAt, lastUsedAt, revokedAt };
}

export async function listKeys(): Promise<KeyList> {
  const { keys, audit } = await request('GET');
  if (!Array.isArray(keys) || !Array.isArray(audit)) throw new Error();
  return {
    keys: keys.map(publicKey),
    audit: audit.map(({ at, keyId, action, result, roomId }: Audit) => {
      if (!timestamp(at) || typeof keyId !== 'string' || typeof action !== 'string' ||
          typeof result !== 'string' || (roomId !== undefined && typeof roomId !== 'string')) throw new Error();
      return { at, keyId, action, result, ...(roomId ? { roomId } : {}) };
    }),
  };
}

function issued({ key, secret }: { key: PublicKey; secret: string }, oldId?: string): string {
  if (publicKey(key).id === oldId || typeof secret !== 'string' || !secret.trim()) throw new Error();
  return secret;
}

export async function createKey(draft: Draft): Promise<string> {
  return issued(await request('POST', '', draft));
}
export async function rotateKey(id: string): Promise<string> {
  return issued(await request('POST', keyPath(id) + '/rotate', {}), id);
}
export async function revokeKey(id: string): Promise<void> {
  await request('DELETE', keyPath(id));
}

// Invalidate even a pending response when the user leaves. The secret lives only in this text node.
export function oneTimeDisplay(dialog: HTMLDialogElement, field: HTMLElement) {
  let generation = 0;
  function clear() {
    generation++;
    field.textContent = '';
    if (dialog.open) dialog.close();
  }
  function begin() {
    const ticket = ++generation;
    return (secret: string) => {
      if (ticket !== generation) return false;
      generation++;
      dialog.showModal();
      field.textContent = secret;
      return true;
    };
  }
  return { begin, clear };
}
