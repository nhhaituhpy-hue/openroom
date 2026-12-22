import { lang } from './i18n';
import { mailbox } from './adminFields';
import { oneTimeDisplay } from './api-keys-client';
import { checkAdmin, draft, readDirectory, readRooms, recipients, saveChange, activationLink,
  type Account, type Department, type Change, type Directory, type Room } from './departments-client';
import { template, words, type Word } from './departments-view';
import './departments.css';

const text = (key: Word) => words[key][lang() === 'vi' ? 1 : 0];
const date = (at: number) => new Date(at).toLocaleString(lang() === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });
const known = (key: unknown): key is Word => typeof key === 'string' && Object.hasOwnProperty.call(words, key);
const identity = (a: Account) => `${a.name} · ${a.email}`;
const views = ['accounts', 'departments', 'rooms', 'audit'] as const;
type View = typeof views[number];
function node<K extends keyof HTMLElementTagNameMap>(tag: K, value = '', cls = '') {
  const el = document.createElement(tag);
  el.textContent = value;
  el.className = cls;
  return el;
}
function label(el: HTMLElement, key?: Word) {
  if (key) el.dataset.dir = key;
  else delete el.dataset.dir;
  el.textContent = key ? text(key) : '';
}
function button(key: Word, click: () => void, target?: string) {
  const b = node('button', text(key), 'ghost');
  b.type = 'button';
  b.dataset.action = key;
  b.onclick = click;
  if (target) b.setAttribute('aria-label', `${text(key)}: ${target}`);
  return b;
}

export function initDepartments(root: HTMLElement, expired: () => void) {
  root.innerHTML = template;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#dir-${id}`)!;
  const btn = (id: string) => get<HTMLButtonElement>(id);
  const input = (id: string) => get<HTMLInputElement>(id);
  const select = (id: string) => get<HTMLSelectElement>(id);
  const dialog = get<HTMLDialogElement>('dialog');
  const form = get<HTMLFormElement>('form');
  const result = get<HTMLDialogElement>('result');
  const link = get('link');
  const display = oneTimeDisplay(result, link);
  const list = get('list');
  const fields = { name: input('name'), email: input('email'), department: select('department'), role: select('role'), owner: select('owner') };
  const errors: Partial<Record<Word, keyof typeof fields>> = {
    'invalid-name': 'name', 'duplicate-department': 'name', 'invalid-email': 'email', 'duplicate-email': 'email',
    'reserved-email': 'email', 'legacy-owner': 'email', 'invalid-department': 'department', 'invalid-role': 'role', 'invalid-owner': 'owner',
  };
  let data: Directory | undefined;
  let rooms: Room[] | undefined;
  let view: View = 'accounts';
  let busy = false;
  let version = 0;
  let copyVersion = 0;
  let expiry = 0;
  let sessionCheck = false;
  let watch: number | undefined;
  let submit: (() => void) | undefined;

  // Another tab may log out or replace the administrator cookie while a modal is open.
  async function verifyEditor() {
    if (root.hidden || sessionCheck || document.hidden || (!dialog.open && !result.open)) return;
    const current = version;
    sessionCheck = true;
    try { await checkAdmin(); }
    catch (reason) {
      if (version !== current) return;
      clearSecret();
      if (reason === 'unauthorized') expired();
    } finally { sessionCheck = false; }
  }
  function clearSecret() {
    ++copyVersion;
    display.clear();
    expiry = 0;
    get('recipient').textContent = get('expiry').textContent = '';
    label(get('copy-status'));
  }
  function dismiss() {
    submit = undefined;
    if (dialog.open) dialog.close();
    form.reset();
    fields.owner.replaceChildren();
    fields.department.replaceChildren();
    get('target').textContent = '';
    feedback();
  }
  function hide() {
    ++version;
    window.clearInterval(watch);
    watch = undefined;
    root.hidden = get('body').hidden = true;
    busy = false;
    clearSecret();
    dismiss();
    data = rooms = undefined;
    input('search').value = '';
    list.replaceChildren();
    view = 'accounts';
  }
  function translate() {
    root.querySelectorAll<HTMLElement>('[data-dir]').forEach(el => label(el, el.dataset.dir as Word));
    if (expiry) get('expiry').textContent = `${text('expires')}: ${date(expiry)}`;
    draw();
  }
  async function refresh(success = false) {
    if (busy || root.hidden || dialog.open) return;
    const current = ++version;
    btn('refresh').disabled = true;
    get('body').hidden = true;
    label(get('status'), 'loading');
    try {
      const snapshot = await readDirectory();
      if (current !== version) return;
      data = snapshot;
      rooms = undefined;
      if (view === 'rooms') {
        try {
          const next = await readRooms();
          if (current !== version) return;
          rooms = next;
        } catch (reason) {
          if (current !== version) return;
          if (reason === 'unauthorized') return expired();
        }
      }
      draw();
      get('body').hidden = false;
      label(get('status'), success ? 'saved' : undefined);
    } catch (reason) {
      if (current !== version) return;
      if (reason === 'unauthorized') return expired();
      label(get('status'), reason === 'rate-limited' ? reason : 'failed');
    } finally {
      if (current === version) btn('refresh').disabled = false;
    }
  }

  function feedback(key?: Word) {
    label(get('error'));
    for (const field of Object.values(fields)) {
      field.setAttribute('aria-invalid', 'false');
      field.setAttribute('aria-describedby', `${field.id}-hint`);
    }
    get('field-error')?.remove();
    if (!key) return;
    const name = errors[key];
    const field = name && fields[name];
    if (!field || field.parentElement!.hidden) return label(get('error'), key);
    const error = node('span', '', 'field-error');
    error.id = 'dir-field-error';
    error.setAttribute('role', 'alert');
    label(error, key);
    field.parentElement!.append(error);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', `${field.id}-hint ${error.id}`);
    field.focus();
  }
  function lock(value: boolean) {
    busy = value;
    for (const el of [...Object.values(fields), btn('cancel'), btn('submit')]) el.disabled = value;
    form.setAttribute('aria-busy', String(value));
  }
  async function write(change: Change, recipient = '') {
    if (busy || !data || !dialog.open || document.hidden) return;
    const current = ++version;
    const reveal = display.begin();
    lock(true);
    feedback('saving');
    try {
      const issued = await saveChange(data.revision, change);
      if (current !== version) return;
      lock(false);
      dismiss();
      if (change.action === 'account') { view = 'accounts'; input('search').value = ''; }
      if (change.action === 'department') view = 'departments';
      get('title').focus();
      if (issued && !document.hidden && reveal(activationLink(location.origin, issued))) {
        expiry = issued.expiresAt;
        get('expiry').textContent = `${text('expires')}: ${date(expiry)}`;
        get('recipient').textContent = recipient;
      }
      void refresh(true);
    } catch (reason) {
      if (current !== version) return;
      lock(false);
      if (reason === 'unauthorized') return expired();
      feedback(known(reason) ? reason : 'uncertain');
    }
  }
  function open(title: Word, target: string, detail: Word | undefined, action: Word,
    visible: (keyof typeof fields)[], onSubmit: () => void) {
    lock(false);
    feedback();
    label(get('heading'), title);
    label(get('detail'), detail);
    get('target').textContent = target;
    label(btn('submit'), action);
    for (const [name, field] of Object.entries(fields)) field.parentElement!.hidden = !visible.some(k => k === name);
    submit = onSubmit;
    dialog.showModal();
    if (visible.length) fields[visible[0]].focus();
    else btn('cancel').focus();
  }
  function ask(action: Word, target: string, detail: Word, change: Change) {
    open(action, target, detail, action, [], () => void write(change, target));
  }
  function options(field: HTMLSelectElement, items: { id: string; name: string }[]) {
    const empty = new Option('', '');
    label(empty, 'select');
    field.replaceChildren(empty, ...items.map(item => new Option(item.name, item.id)));
  }
  function edit(kind: 'department' | 'account', existing?: Account | Department) {
    if (!data) return;
    const dept = kind === 'department';
    const title = dept ? (existing ? 'editDepartment' : 'addDepartment') : (existing ? 'editAccount' : 'addAccount');
    const account = existing && 'role' in existing ? existing : undefined;
    label(form.querySelector('label[for=dir-name]')!, dept ? 'deptName' : 'name');
    label(get('name-hint'), dept ? 'deptHint' : 'nameHint');
    fields.name.value = existing?.name ?? '';
    fields.role.value = account?.role ?? 'host';
    options(fields.department, data.departments.filter(d => !d.disabled));
    const target = account ? `${account.email} · ${departmentName(account.departmentId)}` : '';
    open(title, target, account ? 'editNote' : undefined, existing ? 'save' : title,
      dept ? ['name'] : account ? ['name', 'role'] : ['name', 'email', 'department', 'role'], () => {
        const change = draft(kind, data!, { name: fields.name.value, email: fields.email.value,
          departmentId: fields.department.value, role: fields.role.value }, mailbox, existing);
        if (typeof change === 'string') return feedback(change);
        void write(change, fields.email.value.trim());
      });
  }
  function handover(room: Room, owners: Account[], target: string) {
    options(fields.owner, owners.map(a => ({ id: a.id, name: identity(a) })));
    open('transfer', target, 'transferNote', 'review', ['owner'], () => {
      const owner = owners.find(a => a.id === fields.owner.value);
      if (!owner) return feedback('invalid-owner');
      // Freeze both identities before confirmation, even for rooms with identical names.
      const next = `${target} → ${identity(owner)}`;
      fields.owner.parentElement!.hidden = true;
      get('target').textContent = next;
      label(btn('submit'), 'transfer');
      submit = () => void write({ action: 'transfer', room, ownerId: owner.id });
      btn('cancel').focus();
    });
  }

  function departmentName(id: string) {
    return data?.departments.find(d => d.id === id)?.name ?? id;
  }
  function row(name: string, meta: string, actions: HTMLElement[], state?: Word) {
    const entry = node('article', '', 'dir-line dir-row');
    const info = node('div', '', 'dir-info');
    const heading = node('div', '', 'dir-line');
    heading.append(node('strong', name));
    if (state) heading.append(node('span', text(state), state === 'active' ? 'live-badge' : 'warn-badge'));
    info.append(heading, node('p', meta));
    const controls = node('div', '', 'dir-line');
    controls.append(...actions);
    entry.append(info, controls);
    list.append(entry);
  }
  function accountRow(a: Account) {
    const target = identity(a);
    const disabled = data!.departments.find(d => d.id === a.departmentId)?.disabled;
    const state = disabled ? 'disabled' : a.disabled ? 'locked' : a.pending ? 'pending' : 'active';
    const lockAction = a.disabled ? 'unlock' : 'lock';
    const resetAction = a.pending ? 'reissue' : 'reset';
    const actions = [button('edit', () => edit('account', a), target),
      button(lockAction, () => ask(lockAction, target, a.disabled ? 'unlockNote' : 'lockNote',
        { action: 'lock', id: a.id, disabled: !a.disabled }), target)];
    if (!disabled && !a.disabled) {
      actions.push(button(resetAction, () => ask(resetAction, target, 'resetNote', { action: 'reset', id: a.id }), target));
      if (!a.pending) actions.push(button('revoke', () => ask('revoke', target, 'revokeNote', { action: 'revoke', id: a.id }), target));
    }
    row(a.name, `${a.email} · ${departmentName(a.departmentId)} · ${text(a.role)}`, actions, state);
  }
  function draw() {
    if (!data) return;
    const { managed, accounts, departments, audit } = data;
    const enabled = departments.some(d => !d.disabled);
    const policy = managed ? 'allow' : 'restrict';
    label(get('policy-state'), managed ? 'managed' : 'domains');
    label(btn('policy'), policy);
    btn('policy').onclick = () => ask(policy, text('policy'), managed ? 'allowNote' : 'restrictNote', { action: 'policy', managed: !managed });
    btn('account-add').disabled = !enabled;
    for (const key of views) {
      const count = key === 'accounts' ? accounts.length : key === 'departments' ? departments.length : undefined;
      btn(key).textContent = text(key) + (count === undefined ? '' : ` (${count})`);
      btn(key).setAttribute('aria-pressed', String(view === key));
    }
    get('filter').hidden = view !== 'accounts' || !accounts.length;
    label(get('note'), view === 'rooms' ? 'roomNote' : !enabled && view !== 'audit' ? 'noDept' : undefined);
    list.replaceChildren();
    if (view === 'accounts') {
      const query = input('search').value.trim().toLowerCase();
      for (const a of accounts) {
        if (`${identity(a)} ${departmentName(a.departmentId)}`.toLowerCase().includes(query)) accountRow(a);
      }
      if (!list.childElementCount && (enabled || accounts.length)) list.append(node('p', text(query ? 'noMatches' : 'noAccounts')));
    } else if (view === 'departments') {
      for (const d of departments) {
        const action = d.disabled ? 'enable' : 'disable';
        const count = accounts.filter(a => a.departmentId === d.id).length;
        row(d.name, `${text('accounts')}: ${count}`, [button('edit', () => edit('department', d), d.name),
          button(action, () => ask(action, d.name, d.disabled ? 'enableNote' : 'disableNote',
            { action: 'department', id: d.id, name: d.name, disabled: !d.disabled }), d.name)], d.disabled ? 'disabled' : 'active');
      }
    } else if (view === 'rooms') {
      if (!rooms?.length) list.append(node('p', text(rooms ? 'noRooms' : 'failed')));
      for (const room of rooms ?? []) {
        const owner = accounts.find(a => a.id === room.ownerId);
        const owners = recipients(room, data);
        const meta = `${departmentName(room.departmentId)} · ${owner ? identity(owner) : room.ownerId}`;
        const target = `${room.name} · ${room.roomId} · ${meta}`;
        row(`${room.name} · ${room.roomId}`, meta, owners.length
          ? [button('transfer', () => handover(room, owners, target), target)] : [node('p', text('noRecipient'))]);
      }
    } else {
      if (!audit.length) list.append(node('p', text('noAudit')));
      const ownerLabel = (id: string) => {
        const account = accounts.find(a => a.id === id);
        return account ? identity(account) : id;
      };
      for (const event of audit) {
        const account = accounts.find(a => a.id === event.target);
        let target = account ? identity(account) : departmentName(event.target);
        if (event.action === 'transfer') {
          target = event.target;
          if (event.fromOwnerId) target += ` · ${text('previousOwner')}: ${ownerLabel(event.fromOwnerId)}`;
          if (event.toOwnerId) target += ` · ${text('owner')}: ${ownerLabel(event.toOwnerId)}`;
        }
        row(known(event.action) ? text(event.action) : event.action, target, [node('time', date(event.at))]);
      }
    }
  }

  for (const key of views) {
    const b = button(key, () => {
      if (view === key) return;
      view = key;
      if (view === 'rooms') void refresh().then(() => { if (!root.hidden) b.focus(); });
      else draw();
    });
    b.id = `dir-${key}`;
    b.setAttribute('aria-controls', 'dir-list');
    get('views').append(b);
  }
  input('search').oninput = draw;
  btn('refresh').onclick = () => void refresh();
  btn('department-add').onclick = () => edit('department');
  btn('account-add').onclick = () => edit('account');
  btn('cancel').onclick = dismiss;
  dialog.oncancel = e => { e.preventDefault(); if (!busy) dismiss(); };
  form.oninput = () => feedback();
  form.onsubmit = e => { e.preventDefault(); if (!busy) submit?.(); };
  btn('copy').onclick = async () => {
    if (!result.open || !link.textContent) return;
    const ticket = ++copyVersion;
    try {
      await navigator.clipboard.writeText(link.textContent);
      if (ticket === copyVersion) label(get('copy-status'), 'copied');
    } catch {
      if (ticket === copyVersion) label(get('copy-status'), 'manual');
    }
  };
  btn('close').onclick = clearSecret;
  btn('clear').onclick = clearSecret;
  result.oncancel = e => { e.preventDefault(); clearSecret(); };
  result.onclose = () => { if (!result.open && link.textContent) clearSecret(); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearSecret();
    else if (dialog.open) void verifyEditor();
    else if (!root.hidden) void refresh();
  });
  document.getElementById('dash-logout')!.addEventListener('click', clearSecret);
  window.addEventListener('pagehide', hide);
  window.addEventListener('focus', verifyEditor);
  document.addEventListener('openroom:lang', translate);
  translate();
  return {
    hide,
    show() {
      root.hidden = false;
      watch ??= window.setInterval(verifyEditor, 30_000);
      void refresh();
    },
  };
}
