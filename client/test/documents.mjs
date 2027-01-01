import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatSize, grantLink, readDocuments } from '../src/documents-model.ts';

test('RP-34/35 private documents dialog: list, upload, and time-limited grants whose token is shown once', () => {
  const view = readDocuments({ roomId: 'r1', limits: { maxBytes: 5242880, maxCount: 10 }, documents: [
    { id: 'd1', name: 'handout.pdf', type: 'pdf', size: 2048, uploadedAt: 5, grants: [
      { id: 'g1', to: 'Lan', expiresAt: 100, createdAt: 1, revokedAt: null, active: true },
      { id: 'g2', to: 'An', expiresAt: 50, createdAt: 1, revokedAt: 40, active: false },
    ] },
    { id: 'd2', name: 'notes.txt', type: 'txt', size: 10, uploadedAt: 6 },
  ] });
  assert.equal(view.documents.length, 2);
  assert.equal(view.documents[0].grants.length, 2);
  assert.equal(view.documents[0].grants[1].revokedAt, 40);
  assert.equal(view.documents[1].grants.length, 0);
  assert.equal(view.maxBytes, 5242880);
  assert.equal(view.maxCount, 10);
  for (const bad of [null, {}, { roomId: 'r' }, { documents: [] }]) assert.equal(readDocuments(bad), null);
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(2048), '2.0 KB');
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB');
  globalThis.location = { origin: 'https://example.test' };
  assert.equal(grantLink('r1', 'd1', 'tok en/+'), 'https://example.test/api/rooms/r1/documents/d1?grant=tok%20en%2F%2B');

  const view_ = readFileSync(new URL('../src/documents-view.ts', import.meta.url), 'utf8');
  assert.ok(view_.includes('/documents?name=${encodeURIComponent(chosen.name)}') && view_.includes("'Content-Type': 'application/octet-stream'"));
  assert.ok(view_.includes('await chosen.arrayBuffer()'));
  assert.ok(view_.includes('/grants`') && view_.includes('JSON.stringify({ to, expiresAt: Date.now() + days * 86_400_000 })'));
  assert.ok(view_.includes("typeof data.token === 'string'") && view_.includes("t('docs.linkOnce', { link: url })"));
  assert.ok(view_.includes("method: 'DELETE'") && view_.includes('/grants/${encodeURIComponent(grantId)}'));
  assert.ok(view_.includes("link.setAttribute('download', '')") && view_.includes("t('docs.tooLarge'") && view_.includes("t('docs.tooMany'"));
  assert.ok(!view_.includes('tokenHash'), 'the view never reads a token hash');
  assert.ok(view_.includes('name.textContent = doc.name') && view_.includes('meta.textContent ='), 'names are written as text');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  for (const id of ['documents-dialog', 'docs-title', 'doc-file', 'doc-file-example', 'doc-upload', 'docs-list', 'docs-status', 'docs-close']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('id="doc-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.txt,.md,.csv"'));
  const admin = readFileSync(new URL('../src/admin.ts', import.meta.url), 'utf8');
  assert.ok(admin.includes('data-documents="${esc(r.roomId)}"') && admin.includes('initDocuments()'));
  const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
  for (const key of ['docs.button', 'docs.note', 'docs.linkOnce', 'docs.revoke', 'docs.fileExample']) assert.equal(i18n.split(`'${key}':`).length - 1, 2, `${key} in both languages`);
  const server = readFileSync(new URL('../../server/src/httpApi.ts', import.meta.url), 'utf8');
  const at = server.indexOf("if (method === 'GET' && tail === 'documents' && !docId)");
  assert.ok(at > 0, 'list route exists');
  const route = server.slice(at, at + 700);
  assert.ok(route.includes('revokedAt: g.revokedAt ?? null') && route.includes('active: grantActive(g, now)'));
  assert.ok(!route.includes('tokenHash'), 'the list never sends a token hash');
});
