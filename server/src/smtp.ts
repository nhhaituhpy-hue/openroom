import dns from 'node:dns/promises';
import os from 'node:os';
import type { SavedMail } from './mailVault.js';
import net from 'node:net';
import tls from 'node:tls';
import { config } from './config.js';

// Minimal SMTP client (no extra dependency) so self-hosters can send OTP and
// invite mail through their own mail server instead of a third-party API.
// Supports implicit TLS (usually port 465), STARTTLS (usually port 587) and
// AUTH LOGIN / AUTH PLAIN. Set SMTP_HOST to enable; Resend is then unused.

interface SendResult { ok: boolean; error?: string }

function encodeHeader(value: string): string {
  return /^[ -~]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`;
}

function addressOf(from: string): string {
  const m = from.match(/<([^>]+)>/);
  return (m ? m[1] : from).trim();
}

type ManagedSmtp = Extract<SavedMail, { provider: 'smtp' }>;

// Only global unicast destinations. In particular exclude IPv4-mapped IPv6,
// transition networks, metadata endpoints and this machine's own addresses.
const excluded = new net.BlockList();
for (const cidr of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3', '168.63.129.16/32',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [ip, bits] = cidr.split('/');
  excluded.addSubnet(ip, Number(bits), net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

async function publicAddress(host: string): Promise<string | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const rows = await Promise.race([
      dns.lookup(host, { all: true }),
      new Promise<never>((_, reject) => { timer = setTimeout(reject, 5000); }),
    ]);
    const local = new net.BlockList();
    for (const entry of Object.values(os.networkInterfaces()).flat()) {
      if (entry) local.addAddress(entry.address, entry.family === 'IPv6' ? 'ipv6' : 'ipv4');
    }
    for (const { address } of rows) {
      const family = net.isIPv4(address) ? 'ipv4' : 'ipv6';
      if (family === 'ipv6' && (!net.isIPv6(address) || !globalV6.check(address, family))) return;
      if (excluded.check(address, family) || local.check(address, family)) return;
    }
    return rows.find(row => row.family === 4)?.address ?? rows[0]?.address;
  } catch { return; }
  finally { clearTimeout(timer); }
}

export async function sendSmtpEmail(to: string[], subject: string, html: string, from: string,
  managed?: ManagedSmtp, active = () => true): Promise<SendResult> {
  const host = managed?.host ?? config.smtpHost;
  if (!host) return { ok: false, error: 'smtp-not-configured' };
  const port = managed?.port ?? config.smtpPort;
  if (managed && port !== 465 && port !== 587) return { ok: false, error: 'invalid-smtp' };
  const address = managed ? await publicAddress(host) : host;
  if (!address || !active()) return { ok: false, error: 'smtp-destination' };
  const secure = managed ? port === 465 : config.smtpSecure;
  const startTls = managed ? port === 587 : config.smtpStartTls;
  const username = managed ? managed.user : config.smtpUser;
  const password = managed ? managed.password : config.smtpPass;
  const helo = managed ? 'openroom.local' : config.smtpHelo || 'openroom.local';
  const verify = { servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2' as const };
  if ([...to, from].some(value => /[\r\n]/.test(value))) return { ok: false, error: 'invalid-address' };
  const fromAddr = addressOf(from);

  return new Promise((resolve) => {
    let socket: net.Socket | tls.TLSSocket;
    let buffer = '';
    let settled = false;
    const waiters: Array<(line: string) => void> = [];
    const lines: string[] = [];

    const deadline = setTimeout(() => fail('smtp-timeout'), 20_000);
    const fail = (error: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({ ok: false, error });
    };
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      try { socket.end(); } catch { /* ignore */ }
      resolve({ ok: true });
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      if (buffer.length > 65536) return fail('smtp-failed');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        if (lines.length > 100) return fail('smtp-failed');
        const waiter = waiters.shift();
        if (waiter) waiter(line); else lines.push(line);
      }
    };
    const readLine = (): Promise<string> => new Promise((res) => {
      const queued = lines.shift();
      if (queued !== undefined) res(queued); else waiters.push(res);
    });
    // Read a (possibly multiline) SMTP reply; returns the final line.
    const readReply = async (): Promise<string> => {
      let line = await readLine();
      while (/^\d{3}-/.test(line)) line = await readLine();
      return line;
    };
    const cmd = async (text: string, expect: string): Promise<string> => {
      if (settled || !active()) throw new Error('SMTP cancelled');
      socket.write(text + '\r\n');
      const reply = await readReply();
      if (!reply.startsWith(expect)) throw new Error('SMTP rejected');
      return reply;
    };

    function watch(s: net.Socket): void {
      s.on('error', () => fail('smtp-failed'));
      s.once('close', () => { if (s === socket) fail('smtp-closed'); });
    }
    // Pin the numeric address but verify the TLS certificate against the DNS name.
    function connect(useTls: boolean, plain?: net.Socket): Promise<net.Socket> {
      return new Promise(res => {
        const target = { host: address!, port };
        const s = useTls
          ? tls.connect({ ...(plain ? { socket: plain } : target), ...verify }, () => res(s))
          : net.connect(target, () => res(s));
        socket = s;
        watch(s);
      });
    }

    (async () => {
      socket = await connect(secure);
      socket.on('data', onData);
      const greeting = await readReply();
      if (!greeting.startsWith('220')) throw new Error('SMTP greeting');
      await cmd(`EHLO ${helo}`, '250');
      if (!secure && startTls) {
        await cmd('STARTTLS', '220');
        socket.removeListener('data', onData);
        socket = await connect(true, socket);
        buffer = ''; lines.length = 0; waiters.length = 0;
        socket.on('data', onData);
        await cmd(`EHLO ${helo}`, '250');
      }
      if (username) {
        const user = Buffer.from(username).toString('base64');
        const pass = Buffer.from(password).toString('base64');
        try {
          await cmd('AUTH LOGIN', '334');
          await cmd(user, '334');
          await cmd(pass, '235');
        } catch {
          await cmd(`AUTH PLAIN ${Buffer.from(`\0${username}\0${password}`).toString('base64')}`, '235');
        }
      }
      await cmd(`MAIL FROM:<${fromAddr}>`, '250');
      for (const rcpt of to) await cmd(`RCPT TO:<${rcpt}>`, '250');
      await cmd('DATA', '354');
      const body = html.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
      const message = [
        `From: ${encodeHeader(from)}`,
        `To: ${to.join(', ')}`,
        `Subject: ${encodeHeader(subject)}`,
        `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0',
        'Content-Type: text/html; charset=UTF-8',
        '',
        body,
        '.',
      ].join('\r\n');
      if (settled || !active()) return fail('smtp-cancelled');
      socket.write(message + '\r\n');
      const queued = await readReply();
      if (!queued.startsWith('250')) throw new Error('SMTP DATA');
      socket.write('QUIT\r\n');
      done();
    })().catch(() => fail('smtp-failed'));
  });
}
