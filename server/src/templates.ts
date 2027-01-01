// RP-30: a room template is the ordinary configuration of a room, nothing
// else. The whitelist is the guarantee: a guest list, an e2ee secret, an
// invite code, the public-schedule flag and recordings have no place here, so
// a template can never carry them into another room.
import { store, type RoomRecord, type RoomTemplate } from './store.js';

export const TEMPLATE_FIELDS = ['waitingRoom', 'durationMinutes', 'audience', 'description', 'important'] as const;

export function templateFromRoom(room: RoomRecord, name?: string, id?: string): RoomTemplate {
  const template: RoomTemplate = {
    id: id ?? `tpl-${Math.random().toString(36).slice(2, 10)}`,
    name: (name ?? room.name).trim().slice(0, 120),
    waitingRoom: room.waitingRoom === true,
    durationMinutes: room.durationMinutes ?? 60,
    createdAt: Date.now(),
  };
  if (typeof room.audience === 'string' && room.audience) template.audience = room.audience;
  if (typeof room.description === 'string' && room.description) template.description = room.description;
  if (room.important === true) template.important = true;
  return template;
}

export function saveTemplate(room: RoomRecord, name?: string): RoomTemplate {
  const templates = (store.data.templates ??= {});
  const template = templateFromRoom(room, name);
  templates[template.id] = template;
  store.save();
  return template;
}

export function listTemplates(): RoomTemplate[] {
  return Object.values(store.data.templates ?? {}).sort((a, b) => b.createdAt - a.createdAt);
}

export function deleteTemplate(id: string): boolean {
  const templates = store.data.templates;
  if (!templates || !Object.hasOwn(templates, id)) return false;
  delete templates[id];
  store.save();
  return true;
}

// The arguments a new room is created with: only the whitelisted settings plus
// the caller's own name, and nothing that identifies the old room.
export function templateArgs(template: RoomTemplate, name: string): Record<string, unknown> {
  return {
    name,
    waitingRoom: template.waitingRoom,
    durationMinutes: template.durationMinutes,
    ...(template.audience ? { audience: template.audience } : {}),
    ...(template.description ? { description: template.description } : {}),
    ...(template.important ? { important: template.important } : {}),
  };
}
