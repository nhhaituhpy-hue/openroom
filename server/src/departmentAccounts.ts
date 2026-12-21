import { hashPassword, passwordWork, verifyPassword } from './owner.js';
import { invalidateLogins, type Session } from './auth.js';
import { mailbox, strongPassword } from './adminFields.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { store } from './store.js';
import { enabled, handoverSchema, validName, type Account, type DirectoryState } from './directoryState.js';

function current(): DirectoryState {
  return store.data.directory ?? { revision: 0, managed: false, departments: [], accounts: [], audit: [] };
}

export function directory() {
  const { revision, managed, departments, accounts, audit } = current();
  return { revision, managed, departments, audit,
    accounts: accounts.map(({ id, email, name, role, departmentId, disabled, activation }) =>
      ({ id, email, name, role, departmentId, disabled, pending: activation !== undefined })),
  };
}

// Copy on write so callers can restore the previous reference if their save fails.
export function recordAction(action: string, target: string, handover?: { fromOwnerId: string; toOwnerId: string }): void {
  const data = current();
  const owners = handover === undefined ? {} : handoverSchema.parse(handover);
  store.data.directory = { ...data, revision: data.revision + 1,
    audit: [{ at: Date.now(), action, target, ...owners }, ...data.audit.slice(0, 499)] };
}

type Input = Record<string, unknown>;
function label(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : '';
  return validName(name) ? name : '';
}

const digest = (token: string) => createHash('sha256').update(token).digest('hex');

// Replace even a link-free account so a revoke invalidates in-flight work.
// Null marks a pending account without a live link. Only reset can issue another.
function discardLink(account: Account): Account {
  return account.activation ? { ...account, activation: null } : { ...account };
}

export function updateDirectory(input: Input) {
  const data = current();
  if (input.revision !== data.revision) return { error: 'stale-directory' };
  const { action, id, disabled } = input;
  const only = (...fields: string[]) => Object.keys(input).every(k => ['action', 'revision', ...fields].includes(k));
  if (action === 'policy') {
    const { managed } = input;
    if (!only('managed') || typeof managed !== 'boolean') return { error: 'invalid-policy' };
    const result = commit({ ...data, managed }, action, managed ? 'managed' : 'domains');
    if (result.ok && managed !== data.managed) {
      const keep = new Set([store.data.admin.email, ...data.accounts.map(a => a.email)]);
      invalidateLogins(email => !keep.has(email));
    }
    return result;
  }
  if (action === 'department') {
    const name = label(input.name);
    if (!name) return { error: 'invalid-name' };
    const existing = data.departments.find(d => d.id === id);
    if (id === undefined ? !only('name') : !existing || !only('id', 'name', 'disabled') || typeof disabled !== 'boolean') {
      return { error: 'invalid-department' };
    }
    if (data.departments.some(d => d !== existing && d.name.normalize().toLowerCase() === name.normalize().toLowerCase())) {
      return { error: 'duplicate-department' };
    }
    const dept = { id: existing?.id ?? randomUUID(), name, disabled: disabled === true };
    const departments = [dept, ...data.departments.filter(d => d !== existing)];
    const statusChanged = existing && existing.disabled !== dept.disabled;
    const accounts = statusChanged ? data.accounts.map(a => {
      if (a.departmentId !== dept.id) return a;
      return dept.disabled ? discardLink(a) : { ...a };
    }) : data.accounts;
    const result = commit({ ...data, departments, accounts }, action, dept.id);
    if (result.ok && statusChanged) {
      const members = new Set(data.accounts.filter(a => a.departmentId === id).map(a => a.email));
      invalidateLogins(email => members.has(email));
    }
    return result;
  }
  const existing = data.accounts.find(a => a.id === id);
  if (action === 'lock') {
    if (!existing || !only('id', 'disabled') || typeof disabled !== 'boolean') return { error: 'invalid-account' };
    return replaceAccount({ ...discardLink(existing), disabled }, disabled ? 'lock' : 'unlock');
  }
  if (action === 'reset') {
    if (!existing || !only('id')) return { error: 'invalid-account' };
    const { activation, passwordHash, ...profile } = existing;
    return provision(profile, action);
  }
  if (action === 'revoke') {
    if (!existing || !only('id')) return { error: 'invalid-account' };
    return replaceAccount(discardLink(existing), action);
  }
  if (action === 'account') {
    const { role, departmentId } = input;
    const name = label(input.name);
    if (!name) return { error: 'invalid-name' };
    if (role !== 'host' && role !== 'manager') return { error: 'invalid-role' };
    if (id !== undefined) {
      if (!existing || !only('id', 'name', 'role')) return { error: 'invalid-account' };
      return replaceAccount({ ...discardLink(existing), name, role }, action);
    }
    if (!only('name', 'role', 'departmentId', 'email')) return { error: 'invalid-account' };
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (!mailbox(email)) return { error: 'invalid-email' };
    if (email === store.data.admin.email.trim().toLowerCase() || data.accounts.some(a => a.email === email)) {
      return { error: 'duplicate-email' };
    }
    // A provisioning link proves possession of the link, not of a historical mailbox.
    const owned = (r: { hostEmail: string }) => r.hostEmail?.trim().toLowerCase() === email;
    if (Object.values(store.data.rooms).some(owned) || Object.values(store.data.meetings).some(owned)) {
      return { error: 'legacy-owner' };
    }
    const dept = data.departments.find(d => d.id === departmentId);
    if (!dept || dept.disabled) return { error: 'invalid-department' };
    return provision({ id: randomUUID(), name, email, role, departmentId: dept.id, disabled: false }, action);
  }
  return { error: 'invalid-action' };
}

function provision(profile: Omit<Account, 'activation' | 'passwordHash'>, action: string) {
  const activationToken = randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 86_400_000;
  const result = replaceAccount({ ...profile, activation: { digest: digest(activationToken), expiresAt } }, action);
  return result.ok ? { ok: true, activationToken, expiresAt } : result;
}

function commit(data: DirectoryState, action: string, target: string) {
  const previous = store.data.directory;
  try {
    store.data.directory = data;
    recordAction(action, target);
    store.save();
  } catch {
    if (previous) store.data.directory = previous;
    else delete store.data.directory;
    return { error: 'storage' };
  }
  return { ok: true };
}

function replaceAccount(member: Account, action: string) {
  const data = current();
  const accounts = [member, ...data.accounts.filter(a => a.id !== member.id)];
  const result = commit({ ...data, accounts }, action, member.id);
  if (result.ok) invalidateLogins(address => address === member.email);
  return result;
}

// Directory writes use copy-on-write. Only a replacement of this account
// invalidates its in-flight password work; unrelated writes stay intact.
export function currentEnabledAccount(member: Account): boolean {
  const data = current();
  return data.accounts.includes(member) && enabled(data, member);
}

export async function activateAccount(token: unknown, password: unknown) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return { error: 'invalid-activation' };
  if (!strongPassword(password)) return { error: 'invalid-password' };
  const data = current();
  const key = digest(token);
  const member = data.accounts.find(a => a.activation?.digest === key);
  if (!member?.activation || Date.now() >= member.activation.expiresAt) return { error: 'invalid-activation' };
  if (!enabled(data, member)) return { error: 'account-disabled' };
  const passwordHash = await passwordWork(() => hashPassword(password));
  if (!passwordHash) return { error: 'rate-limited' };
  if (!currentEnabledAccount(member) || Date.now() >= member.activation.expiresAt) return { error: 'invalid-activation' };
  const { activation, ...rest } = member;
  return replaceAccount({ ...rest, passwordHash }, 'activate');
}

export function activeAccount(email: string) {
  const data = current();
  const member = data.accounts.find(a => a.email === email);
  if (!member?.passwordHash || !enabled(data, member)) return;
  const { id, departmentId, role, name } = member;
  return { id, departmentId, role, name, email };
}

export function accountProfile(email: string) {
  const member = activeAccount(email);
  if (!member) return;
  const { id, name, departmentId, role } = member;
  const departmentName = current().departments.find(d => d.id === departmentId)!.name;
  return { id, name, departmentId, departmentName, role };
}

export async function changePassword(session: Session, previous: unknown, password: unknown) {
  const data = current();
  const member = data.accounts.find(a => a.email === session.email);
  const hash = member?.passwordHash;
  if (session.role !== 'host' || !member || !hash || !enabled(data, member)) return { error: 'forbidden' };
  if (!strongPassword(password)) return { error: 'invalid-password' };
  if (typeof previous !== 'string' || previous.length > 256) return { error: 'invalid-login' };
  const passwordHash = await passwordWork(async () => {
    if (!await verifyPassword(previous, hash)) return false;
    return hashPassword(password);
  });
  if (passwordHash === undefined) return { error: 'rate-limited' };
  if (!session.active() || !currentEnabledAccount(member)) return { error: 'unauthorized' };
  if (!passwordHash) return { error: 'invalid-login' };
  return replaceAccount({ ...member, passwordHash }, 'change-password');
}
