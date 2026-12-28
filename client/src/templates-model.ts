// RP-30: room templates as the dashboard shows them. Pure — no DOM, no
// network. A template carries ordinary room settings only; the server's
// whitelist is the guarantee, this only reads what it sent.
export interface RoomTemplate {
  id: string; name: string; waitingRoom: boolean; durationMinutes: number;
  audience?: string; description?: string; important?: boolean; createdAt: number;
}

export function readTemplates(data: unknown): RoomTemplate[] | null {
  if (!data || typeof data !== 'object') return null;
  const list = (data as Record<string, unknown>).templates;
  if (!Array.isArray(list)) return null;
  const out: RoomTemplate[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    if (typeof t.id !== 'string' || typeof t.name !== 'string') continue;
    out.push({
      id: t.id, name: t.name, waitingRoom: t.waitingRoom === true,
      durationMinutes: typeof t.durationMinutes === 'number' ? t.durationMinutes : 60,
      ...(typeof t.audience === 'string' && t.audience ? { audience: t.audience } : {}),
      ...(typeof t.description === 'string' && t.description ? { description: t.description } : {}),
      ...(t.important === true ? { important: true } : {}),
      createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
    });
  }
  return out;
}
