import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-backup-'));
process.env.DATA_DIR = dir;
const { store } = await import('../dist/store.js');
const { saveAI, aiSettings } = await import('../dist/aiSettings.js');
const { saveProtection, readProtection } = await import('../dist/protectionSettings.js');
const { saveMailSettings } = await import('../dist/mailVault.js');
const { savePolicy } = await import('../dist/usageStats.js');
const { exportConfigBackup } = await import('../dist/configBackup.js');

store.commitAdmin({ ...store.data.admin, configured: true, email: 'owner@example.test', allowedDomains: ['example.test'], setupAt: 1700000000000, fromEmail: 'no-reply@example.test' });
const data = store.data;
data.retentionDays = 45;
data.storage = { policy: { mode: 'both', days: 30 }, revision: 'storage-rev' };
const deptId = randomUUID();
data.directory = { revision: 1, managed: true, departments: [{ id: deptId, name: 'Tổ Toán', disabled: false }],
  accounts: [{ id: randomUUID(), departmentId: deptId, name: 'Cô Lan', email: 'lan@example.test', role: 'host', disabled: false,
    passwordHash: 'scrypt-v1:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }], audit: [] };
data.templates = { t1: { id: 't1', name: 'Tiết học mẫu', waitingRoom: false, durationMinutes: 45 } };
data.rooms = { 'INVITE-CODE-SECRET': { inviteCode: 'INVITE-CODE-SECRET', roomId: 'room-1', hostEmail: 'host@example.test' } };

const aiKey = 'sk-' + randomUUID().replaceAll('-', '');
const ai = aiSettings();
saveAI({ enabled: true, transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini', maxMinutes: 90, language: 'vi',
  revision: ai.revision, apiKey: aiKey, localAsrUrl: 'http://127.0.0.1:9000', localLlmUrl: 'http://127.0.0.1:11434', localLlmModel: 'qwen2.5:7b' });
const protection = readProtection();
const protectionSecret = 'P'.repeat(40);
saveProtection({ revision: protection.revision, enabled: true, burst: 30, roomLimit: 150, retrySeconds: 3, mode: 'always', provider: 'altcha',
  siteKey: 'site-key-public-1234567890', secret: protectionSecret });
saveMailSettings({ provider: 'smtp', from: 'no-reply@example.test', host: 'smtp.example.test', port: 587, user: 'mailer-user', password: 'mail-password-value-999' });
savePolicy({ enabled: true, retentionDays: 14, revision: 'initial' });

test('RP-54 the backup package says what it contains and what it leaves out, and no secret or personal value is in it', () => {
  const pkg = exportConfigBackup(Date.UTC(2026, 0, 5, 10));
  assert.equal(pkg.format, 'openroom-config');
  assert.equal(pkg.version, 1);
  assert.equal(pkg.exportedAt, '2026-01-05T10:00:00.000Z');
  assert.match(pkg.warning, /excluded are not in this package and cannot be restored/i);

  // included: ordinary configuration
  assert.deepEqual(pkg.included['admin.allowedDomains'], ['example.test']);
  assert.equal(pkg.included['admin.retentionDays'], 45);
  assert.deepEqual(pkg.included['storage.policy'], { mode: 'both', days: 30 });
  assert.deepEqual(pkg.included['directory.departments'], [{ id: deptId, name: 'Tổ Toán', disabled: false }]);
  assert.equal(pkg.included['ai'].enabled, true);
  assert.equal(pkg.included['ai'].summaryModel, 'gpt-5.4-mini');
  assert.equal(pkg.included['ai'].localAsrUrl, 'http://127.0.0.1:9000');
  assert.equal(pkg.included['protection'].provider, 'altcha');
  assert.equal(pkg.included['protection'].siteKey, 'site-key-public-1234567890');
  assert.deepEqual(pkg.included['mail'], { provider: 'smtp', from: 'no-reply@example.test', host: 'smtp.example.test', port: 587 });
  assert.deepEqual(pkg.included['stats.policy'], { enabled: true, retentionDays: 14 });
  assert.ok(pkg.included['templates'].t1);
  assert.deepEqual(Object.keys(pkg.included).sort(), pkg.manifest.included.map((m) => m.key).sort(), 'the manifest lists every included key');

  // excluded: listed by name, not restorable, and genuinely absent
  const excludedKeys = pkg.manifest.excluded.map((m) => m.key).join(' ');
  for (const item of ['ai.apiKey', 'protection.secret', 'mail.apiKey', 'directory.accounts', 'rooms', 'recordings']) {
    assert.ok(excludedKeys.includes(item), `manifest names ${item}`);
  }
  assert.ok(pkg.manifest.excluded.every((m) => m.restorable === false));
  assert.ok(pkg.manifest.included.every((m) => m.restorable === true));
  assert.ok(!('apiKey' in pkg.included['ai']) && !('revision' in pkg.included['ai']));
  assert.ok(!('secret' in pkg.included['protection']));
  assert.ok(!('user' in pkg.included['mail']) && !('password' in pkg.included['mail']) && !('apiKey' in pkg.included['mail']));
  assert.ok(!('revision' in pkg.included['stats.policy']));
  assert.ok(!('accounts' in pkg.included['directory.departments'][0]));

  const text = JSON.stringify(pkg);
  for (const secret of [aiKey, protectionSecret, 'mail-password-value-999', 'mailer-user', 'scrypt-v1:', 'lan@example.test', 'host@example.test', 'INVITE-CODE-SECRET', 'Cô Lan']) {
    assert.ok(!text.includes(secret), `package must not contain ${secret.slice(0, 12)}…`);
  }
  assert.ok(!/sk-[A-Za-z0-9_-]{20,}|re_[A-Za-z0-9_-]{18,}|scrypt-v1:/.test(text), 'no credential shapes in the package');

  // the endpoint is admin-only and served as a download
  const http = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const block = http.slice(http.indexOf("if (path === '/api/admin/config-backup' && method === 'GET')"), http.indexOf("if (path === '/api/admin/usage-policy')"));
  assert.ok(block.includes("if (s?.role !== 'admin') return sendJson(res, 401"), 'admin only');
  assert.ok(block.includes("'content-disposition': `attachment; filename=\"openroom-config-${backup.exportedAt.slice(0, 10)}.json\"`"));
  assert.ok(block.includes('JSON.stringify(backup, null, 2)'));
  fs.rmSync(dir, { recursive: true, force: true });
});
