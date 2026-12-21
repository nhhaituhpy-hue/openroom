import { mailbox } from './adminFields.js';
import { z } from 'zod';

export function validName(value: string): boolean {
  return !!value && value === value.trim() && Array.from(value).length <= 80 && !/[\x00-\x1f\x7f]/.test(value);
}

const department = z.strictObject({ id: z.uuid(), name: z.string().refine(validName), disabled: z.boolean() });
const account = z.strictObject({
  id: z.uuid(), departmentId: z.uuid(), name: z.string().refine(validName),
  email: z.string().refine(s => mailbox(s) && s === s.toLowerCase()),
  role: z.enum(['manager', 'host']), disabled: z.boolean(),
  activation: z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/), expiresAt: z.int().positive() }).nullable().optional(),
  passwordHash: z.string().regex(/^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{64}$/).optional(),
}).refine(a => (a.activation !== undefined) !== !!a.passwordHash);
export const handoverSchema = z.strictObject({ fromOwnerId: z.uuid(), toOwnerId: z.uuid() });
const audit = z.strictObject({
  at: z.int().nonnegative(), action: z.string(), target: z.string(), ...handoverSchema.partial().shape,
}).refine(entry => (entry.fromOwnerId === undefined) === (entry.toOwnerId === undefined));
const schema = z.strictObject({
  revision: z.int().nonnegative(), managed: z.boolean(), departments: z.array(department),
  accounts: z.array(account), audit: z.array(audit).max(500),
});
export type DirectoryState = z.infer<typeof schema>;

export function validDirectory(data: DirectoryState, admin: string): boolean {
  if (!schema.safeParse(data).success) return false;
  const ids = new Set(data.departments.map(d => d.id));
  const names = new Set(data.departments.map(d => d.name.normalize().toLowerCase()));
  const emails = new Set([admin.trim().toLowerCase()]);
  const accountIds = new Set<string>();
  for (const row of data.accounts) {
    if (!ids.has(row.departmentId) || emails.has(row.email) || accountIds.has(row.id)) return false;
    emails.add(row.email);
    accountIds.add(row.id);
  }
  return ids.size === data.departments.length && names.size === ids.size;
}

export type Account = DirectoryState['accounts'][number];
export function enabled(data: DirectoryState, member: Account): boolean {
  return !member.disabled && data.departments.some(d => d.id === member.departmentId && !d.disabled);
}
