// RP-34/35: the admin dialog for one room's private documents — upload, list,
// download, and time-limited grants that can be revoked. The grant token is
// shown once, right after it is created, and never again.
import { t } from './i18n';
import { formatSize, grantLink, readDocuments, type MeetingDocument, type DocumentsView } from './documents-model';

export function initDocuments() {
  const dialog = document.getElementById('documents-dialog') as HTMLDialogElement | null;
  const rooms = document.getElementById('dash-rooms');
  if (!dialog || !rooms) return;
  const dialogEl: HTMLDialogElement = dialog;
  const title = document.getElementById('docs-title')!;
  const list = document.getElementById('docs-list')!;
  const status = document.getElementById('docs-status')!;
  const file = document.getElementById('doc-file') as HTMLInputElement | null;
  const upload = document.getElementById('doc-upload') as HTMLButtonElement | null;
  const close = document.getElementById('docs-close') as HTMLButtonElement | null;
  if (!file || !upload) return;
  const fileEl: HTMLInputElement = file;
  const uploadEl: HTMLButtonElement = upload;
  let roomId = '';
  let roomName = '';
  let view: DocumentsView | null = null;
  let busy = false;

  function render() {
    list.replaceChildren();
    if (!view) return;
    for (const doc of view.documents) list.append(row(doc));
  }

  function row(doc: MeetingDocument) {
    const li = document.createElement('li');
    li.className = 'doc-row';
    const head = document.createElement('div');
    head.className = 'doc-head';
    const name = document.createElement('strong');
    name.textContent = doc.name;
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = ` — ${doc.type || '?'} · ${formatSize(doc.size)}`;
    const link = document.createElement('a');
    link.className = 'ghost compact';
    link.href = `/api/rooms/${encodeURIComponent(roomId)}/documents/${encodeURIComponent(doc.id)}`;
    link.setAttribute('download', '');
    link.textContent = t('docs.download');
    head.append(name, meta, link);
    li.append(head);
    const grants = document.createElement('ul');
    grants.className = 'doc-grants';
    for (const grant of doc.grants) {
      const item = document.createElement('li');
      const state = grant.revokedAt !== null ? t('docs.revoked') : grant.active ? t('docs.active') : t('docs.expired');
      const when = new Date(grant.expiresAt).toISOString().slice(0, 16).replace('T', ' ');
      item.textContent = `${grant.to || '—'} · ${state} · ${t('docs.until', { when: `${when} UTC` })} `;
      if (grant.active) {
        const revoke = document.createElement('button');
        revoke.type = 'button';
        revoke.className = 'close compact';
        revoke.textContent = t('docs.revoke');
        revoke.addEventListener('click', () => void revokeGrant(doc, grant.id));
        item.append(revoke);
      }
      grants.append(item);
    }
    li.append(grants);
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const to = document.createElement('input');
    to.type = 'email';
    to.placeholder = t('docs.toPlaceholder');
    to.setAttribute('aria-label', t('docs.to'));
    const days = document.createElement('select');
    days.setAttribute('aria-label', t('docs.days'));
    for (const d of [1, 7, 30, 90]) {
      const option = document.createElement('option');
      option.value = String(d);
      option.textContent = d === 1 ? t('docs.oneDay') : t('docs.daysN', { n: String(d) });
      days.append(option);
    }
    days.value = '7';
    const grant = document.createElement('button');
    grant.type = 'button';
    grant.className = 'ghost compact';
    grant.textContent = t('docs.grant');
    grant.addEventListener('click', () => void createGrant(doc, to.value.trim(), Number(days.value)));
    actions.append(to, days, grant);
    li.append(actions);
    return li;
  }

  async function refresh() {
    if (!roomId) return;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/documents`, {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' },
      });
      const parsed = response.ok ? readDocuments(await response.json().catch(() => null)) : null;
      view = parsed;
      if (!parsed) status.textContent = t('docs.unreadable');
      render();
    } catch { status.textContent = t('docs.unreadable'); }
  }

  async function createGrant(doc: MeetingDocument, to: string, days: number) {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/documents/${encodeURIComponent(doc.id)}/grants`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-OpenRoom': '1' },
        body: JSON.stringify({ to, expiresAt: Date.now() + days * 86_400_000 }),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok && typeof data.token === 'string') {
        const url = grantLink(roomId, doc.id, data.token);
        status.textContent = t('docs.linkOnce', { link: url });
        await refresh();
      } else if (data?.error === 'invalid-input') status.textContent = t('docs.invalidGrant');
      else status.textContent = t('docs.failed', { reason: String(data?.error ?? response.status) });
    } catch { status.textContent = t('docs.failed', { reason: 'network' }); }
    busy = false;
  }

  async function revokeGrant(doc: MeetingDocument, grantId: string) {
    if (busy) return;
    busy = true;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/documents/${encodeURIComponent(doc.id)}/grants/${encodeURIComponent(grantId)}`, {
        method: 'DELETE', credentials: 'same-origin', cache: 'no-store', headers: { 'X-OpenRoom': '1' },
      });
      status.textContent = response.ok ? t('docs.revokedDone') : t('docs.failed', { reason: String(response.status) });
      await refresh();
    } catch { status.textContent = t('docs.failed', { reason: 'network' }); }
    busy = false;
  }

  uploadEl.addEventListener('click', async () => {
    const chosen = fileEl.files?.[0];
    if (!chosen || busy || !roomId) return;
    busy = true;
    uploadEl.disabled = true;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/documents?name=${encodeURIComponent(chosen.name)}`, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/octet-stream', 'X-OpenRoom': '1' },
        body: await chosen.arrayBuffer(),
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.ok) { status.textContent = t('docs.uploaded'); fileEl.value = ''; await refresh(); }
      else if (data?.error === 'too-large') status.textContent = t('docs.tooLarge', { max: formatSize(view?.maxBytes ?? 0) });
      else if (data?.error === 'too-many') status.textContent = t('docs.tooMany', { n: String(view?.maxCount ?? 0) });
      else if (data?.error === 'bad-type' || data?.error === 'empty') status.textContent = t('docs.badType');
      else status.textContent = t('docs.failed', { reason: String(data?.error ?? response.status) });
    } catch { status.textContent = t('docs.failed', { reason: 'network' }); }
    busy = false;
    uploadEl.disabled = false;
  });

  rooms.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement | null)?.closest('[data-documents]') as HTMLButtonElement | null;
    if (!button) return;
    roomId = button.dataset.documents!;
    roomName = button.dataset.documentsName ?? '';
    view = null;
    title.textContent = t('docs.title', { name: roomName });
    status.textContent = '';
    fileEl.value = '';
    render();
    if (!dialogEl.open) dialogEl.showModal();
    await refresh();
  });

  close?.addEventListener('click', () => dialogEl.close());
  dialogEl.addEventListener('click', (event) => { if (event.target === dialogEl) dialogEl.close(); });
  return { show() { /* opened from a room row */ } };
}
