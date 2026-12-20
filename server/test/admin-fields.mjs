import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-fields-'));
const file = path.join(dir, 'openroom.json');
const adminEmail = 'admin@example.com';
const fromEmail = 'OpenRoom <no-reply@example.com>';
Object.assign(process.env, { DATA_DIR: dir, FROM_EMAIL: fromEmail, SMTP_HOST: '', RESEND_API_KEY: '' });
const { handleApi } = await import('../dist/httpApi.js');
const { config } = await import('../dist/config.js');
const { store } = await import('../dist/store.js');
const { issueSession } = await import('../dist/auth.js');
const server = http.createServer((req, res) => handleApi(req, res, {}));
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const origin = `http://127.0.0.1:${server.address().port}`;
async function submit(fields, session) {
  const headers = { origin, 'x-openroom': '1', 'content-type': 'application/json' };
  if (session) headers.cookie = `__Host-openroom=${session}`;
  const response = await fetch(`${origin}/api/admin/${session ? 'config' : 'setup'}`, {
    method: session ? 'PUT' : 'POST', headers, body: JSON.stringify(fields),
  });
  return [response.status, (await response.json()).error];
}
const valid = { name: 'Workshop', password: randomBytes(24).toString('hex'), adminEmail, fromEmail, allowedDomains: ['example.com'] };
const invalid = [
  ...['a@b', 'Name <a@-example.com>', 'a@ex..com', 'a..b@example.com', 'a@example.com\r\nBcc: b@example.com',
    'Name <a@example.com> extra', '<a@example.com>', 'a@example.com, b@example.com', 12, null]
    .map(value => [{ fromEmail: value }, 'invalid-from-email']),
  ...['https://example.com', 'x@example.com', 'foo', '-bad.org', 'bad-.org', 'bad..org', 'bad_domain.org',
    'a'.repeat(64) + '.org', '127.0.0.1', 'bad domain.net', '*example.org', '', null, 42]
    .map(value => [{ allowedDomains: ['example.com', value] }, 'invalid-allowed-domains']),
  [{ fromEmail: 'OpenRoom no-reply@example.com' }, 'invalid-from-email'],
  [{ allowedDomains: ['openroom no-reply@example.com'] }, 'invalid-allowed-domains'],
];

test('bad sender and domains cannot claim the instance or modify a valid configuration', async () => {
  store.save();
  const snapshot = () => [structuredClone(store.data.admin), fs.readFileSync(file, 'utf8')];
  const before = snapshot();
  for (const [fields, error] of invalid) {
    assert.deepEqual(await submit({ ...valid, ...fields }), [400, error]);
    assert.deepEqual(snapshot(), before);
  }
  assert.deepEqual(await submit({ ...valid, adminEmail: 'admin@-example.com' }), [400, 'invalid-admin-email']);
  assert.deepEqual(snapshot(), before);
  config.fromEmail = 'OpenRoom no-reply@example.com';
  try {
    assert.deepEqual(await submit({ ...valid, fromEmail: '' }), [400, 'invalid-from-email']);
    assert.deepEqual(snapshot(), before);
  } finally { config.fromEmail = fromEmail; }
  assert.deepEqual(await submit(valid), [200, undefined]);
  const session = issueSession(adminEmail, 'admin');
  const configured = snapshot();
  for (const [fields, error] of invalid) {
    assert.deepEqual(await submit({ driveFolderId: 'not-saved', ...fields }, session), [400, error]);
    assert.deepEqual(snapshot(), configured);
  }
  for (const value of ['no-reply@example.com', 'Lớp học <teacher+one@example.com>', '']) {
    assert.deepEqual(await submit({ fromEmail: value, allowedDomains: [' Example.COM ', 'school.edu.vn'] }, session), [200, undefined]);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')).admin;
    assert.equal(saved.fromEmail, value || fromEmail);
    assert.deepEqual(saved.allowedDomains, ['example.com', 'school.edu.vn']);
  }
  for (const policy of ['*', '*.example.org']) {
    assert.deepEqual(await submit({ allowedDomains: [policy] }, session), [200, undefined]);
  }
});

// Both Docker build contexts must remain self-contained.
test('browser and server enforce identical format rules', () => {
  const read = name => fs.readFileSync(new URL(name, import.meta.url), 'utf8');
  assert.equal(read('../src/adminFields.ts'), read('../../client/src/adminFields.ts'));
});
