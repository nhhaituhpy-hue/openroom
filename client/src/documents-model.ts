// RP-34/35: private documents of a meeting, as the admin dialog shows them.
// Pure — no DOM, no network. A grant never carries its token: the server shows
// a token once, when the grant is created.
export interface DocGrantView { id: string; to: string; expiresAt: number; createdAt: number; revokedAt: number | null; active: boolean }
export interface MeetingDocument { id: string; name: string; type: string; size: number; uploadedAt: number; grants: DocGrantView[] }
export interface DocumentsView { roomId: string; documents: MeetingDocument[]; maxBytes: number; maxCount: number }

export function readDocuments(data: unknown): DocumentsView | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (typeof d.roomId !== 'string' || !Array.isArray(d.documents)) return null;
  const documents: MeetingDocument[] = [];
  for (const item of d.documents) {
    if (!item || typeof item !== 'object') continue;
    const doc = item as Record<string, unknown>;
    if (typeof doc.id !== 'string' || typeof doc.name !== 'string') continue;
    const grants: DocGrantView[] = [];
    if (Array.isArray(doc.grants)) {
      for (const g of doc.grants) {
        if (!g || typeof g !== 'object') continue;
        const grant = g as Record<string, unknown>;
        if (typeof grant.id !== 'string' || typeof grant.expiresAt !== 'number') continue;
        grants.push({
          id: grant.id, to: typeof grant.to === 'string' ? grant.to : '',
          expiresAt: grant.expiresAt, createdAt: typeof grant.createdAt === 'number' ? grant.createdAt : 0,
          revokedAt: typeof grant.revokedAt === 'number' ? grant.revokedAt : null, active: grant.active === true,
        });
      }
    }
    documents.push({
      id: doc.id, name: doc.name, type: typeof doc.type === 'string' ? doc.type : '',
      size: typeof doc.size === 'number' ? doc.size : 0,
      uploadedAt: typeof doc.uploadedAt === 'number' ? doc.uploadedAt : 0, grants,
    });
  }
  const limits = (d.limits ?? {}) as Record<string, unknown>;
  return {
    roomId: d.roomId, documents,
    maxBytes: typeof limits.maxBytes === 'number' ? limits.maxBytes : 0,
    maxCount: typeof limits.maxCount === 'number' ? limits.maxCount : 0,
  };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The one-time download link for a grant. Built from the current origin only. */
export function grantLink(roomId: string, docId: string, token: string): string {
  return `${location.origin}/api/rooms/${encodeURIComponent(roomId)}/documents/${encodeURIComponent(docId)}?grant=${encodeURIComponent(token)}`;
}
