import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import tls from 'node:tls';
import net from 'node:net';
import { EventEmitter } from 'node:events';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openroom-upgrade-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const vaultKey = randomBytes(32);
Object.assign(process.env, { DATA_DIR: dir, RESEND_API_KEY: '', MAIL_VAULT_KEY: vaultKey.toString('hex'),
  SMTP_HOST: '', SMTP_USER: '', SMTP_PASS: '', LOG_OTP: '0' });
const { config } = await import('../dist/config.js');
const { effectiveMail, deliverMail } = await import('../dist/mailTransport.js');
const { saveMailSettings, readMailSettings } = await import('../dist/mailVault.js');
const { sendEmail } = await import('../dist/auth.js');
const from = 'sender@example.test';
const to = ['owner@example.test'];
const apiKey = 're_' + randomBytes(24).toString('hex');
const draft = { provider: 'resend', from, apiKey };
const smtp = { provider: 'smtp', from, host: 'smtp.example.test', port: 465, user: 'user', password: randomBytes(24).toString('hex') };

test('preserve SMTP > environment Resend > legacy vault; explicit off and corrupt overrides never fall through', async t => {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', vaultKey, nonce);
  cipher.setAAD(Buffer.from('openroom:resend:v1'));
  const encrypted = Buffer.concat([cipher.update(apiKey), cipher.final()]);
  const legacy = Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  const file = path.join(dir, 'mail.vault');
  fs.writeFileSync(file, legacy, { mode: 0o600 });
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'accepted' }));
  assert.equal(effectiveMail().provider, 'resend');
  assert.ok((await sendEmail(to, 'fixture', 'body')).ok);
  assert.ok(send.mock.calls[0].arguments[1].headers.Authorization === `Bearer ${apiKey}`);
  config.resendApiKey = randomBytes(32).toString('hex');
  assert.ok((await sendEmail(to, 'fixture', 'body')).ok);
  assert.ok(send.mock.calls[1].arguments[1].headers.Authorization === `Bearer ${config.resendApiKey}`);
  config.smtpHost = 'internal';
  assert.equal(effectiveMail().provider, 'smtp');
  saveMailSettings(draft);
  assert.equal(effectiveMail().provider, 'resend');
  assert.ok(!fs.existsSync(path.join(dir, 'mail-settings.key')));
  config.mailVaultKey = randomBytes(32).toString('hex');
  assert.equal(effectiveMail().provider, 'none');
  assert.equal(effectiveMail().source, 'locked');
  config.mailVaultKey = vaultKey.toString('hex');
  assert.ok(readMailSettings().apiKey === apiKey);
  saveMailSettings({ provider: 'none' });
  assert.equal(effectiveMail().provider, 'none');
  assert.ok(!(await sendEmail(to, 'fixture', 'body')).ok);
  assert.ok(fs.readFileSync(file).equals(legacy));
  assert.equal(send.mock.callCount(), 2);
});

test('no SMTP connection for private, mixed, reserved or mapped DNS results', async t => {
  const connect = t.mock.method(tls, 'connect', () => { throw new Error('unexpected'); });
  let address;
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34' }, { address }]);
  for (address of ['127.0.0.1', '10.0.0.1', '172.16.1.1', '192.168.1.1', '100.64.0.1', '169.254.169.254',
    '198.18.0.1', '224.0.0.1', '::1', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1', '2001:db8::1', '2002:7f00::1']) {
    assert.ok(!(await deliverMail(smtp, to, 'fixture', 'body')).ok);
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('pin the checked address; verify original TLS name; authenticate only after TLS for both ports', async t => {
  const address = '93.184.216.34';
  const lookup = t.mock.method(dns, 'lookup', async () => [{ address, family: 4 }]);
  const connections = [];
  const writes = [];
  function connect(options, ready, secure) {
    connections.push({ options, secure });
    const socket = new EventEmitter();
    socket.end = socket.destroy = socket.setTimeout = () => socket;
    socket.write = line => {
      const command = line.split(/[ \r]/)[0];
      writes.push({ command, secure });
      const code = ({ AUTH: 334, STARTTLS: 220, DATA: 354, QUIT: 221 })[command] ??
        (line.trim() === Buffer.from(smtp.user).toString('base64') ? 334 :
          line.trim() === Buffer.from(smtp.password).toString('base64') ? 235 : 250);
      setImmediate(() => socket.emit('data', Buffer.from(`${code} OK\r\n`)));
      return true;
    };
    setImmediate(() => {
      ready();
      if (!options.socket) setImmediate(() => socket.emit('data', Buffer.from('220 ready\r\n')));
    });
    return socket;
  }
  t.mock.method(tls, 'connect', (options, ready) => connect(options, ready, true));
  t.mock.method(net, 'connect', (options, ready) => connect(options, ready, false));
  for (const port of [465, 587]) assert.ok((await deliverMail({ ...smtp, port }, to, 'fixture', 'body')).ok);
  assert.equal(lookup.mock.callCount(), 2);
  assert.equal(connections.length, 3);
  for (const { options, secure } of connections) {
    if (!options.socket) assert.equal(options.host, address);
    if (secure) {
      assert.equal(options.servername, smtp.host);
      assert.equal(options.rejectUnauthorized, true);
    }
  }
  assert.deepEqual(writes.filter(w => !w.secure).map(w => w.command), ['EHLO', 'STARTTLS']);
  assert.equal(writes.filter(w => w.command === 'AUTH').length, 2);
});

test('a failed STARTTLS handshake cannot fall back to plaintext or leak credentials', async t => {
  t.mock.method(dns, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  const commands = [];
  t.mock.method(net, 'connect', (_, ready) => {
    const socket = new EventEmitter();
    socket.destroy = () => socket;
    socket.write = line => {
      const command = line.split(/[ \r]/)[0];
      commands.push(command);
      const code = command === 'EHLO' ? 250 : 220;
      setImmediate(() => socket.emit('data', Buffer.from(`${code} OK\r\n`)));
    };
    setImmediate(() => { ready(); setImmediate(() => socket.emit('data', Buffer.from('220 ready\r\n'))); });
    return socket;
  });
  t.mock.method(tls, 'connect', () => {
    const socket = new EventEmitter();
    socket.destroy = () => socket;
    setImmediate(() => socket.emit('error', new Error(smtp.password)));
    return socket;
  });
  const result = await deliverMail({ ...smtp, port: 587 }, to, 'fixture', 'body');
  assert.ok(!result.ok && !JSON.stringify(result).includes(smtp.password));
  assert.deepEqual(commands, ['EHLO', 'STARTTLS']);
});
