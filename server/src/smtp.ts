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

export async function sendSmtpEmail(to: string[], subject: string, html: string, from: string): Promise<SendResult> {
  const host = config.smtpHost;
  if (!host) return { ok: false, error: 'smtp-not-configured' };
  const port = config.smtpPort;
  const secure = config.smtpSecure;
  const helo = config.smtpHelo || 'openroom.local';
  const fromAddr = addressOf(from);

  return new Promise((resolve) => {
    let socket: net.Socket | tls.TLSSocket;
    let buffer = '';
    let settled = false;
    const waiters: Array<(line: string) => void> = [];
    const lines: string[] = [];

    const fail = (error: string) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve({ ok: false, error });
    };
    const done = () => {
      if (settled) return;
      settled = true;
      try { socket.end(); } catch { /* ignore */ }
      resolve({ ok: true });
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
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
      socket.write(text + '\r\n');
      const reply = await readReply();
      if (!reply.startsWith(expect)) throw new Error(`SMTP ${text.split(' ')[0]} -> ${reply.slice(0, 200)}`);
      return reply;
    };

    const connect = (useTls: boolean): Promise<net.Socket | tls.TLSSocket> => new Promise((res, rej) => {
      const s = useTls
        ? tls.connect({ host, port, servername: host }, () => res(s))
        : net.connect({ host, port }, () => res(s));
      s.setTimeout(20000, () => rej(new Error('SMTP timeout')));
      s.once('error', rej);
    });

    (async () => {
      socket = await connect(secure);
      socket.on('data', onData);
      const greeting = await readReply();
      if (!greeting.startsWith('220')) throw new Error(`SMTP greeting -> ${greeting.slice(0, 200)}`);
      let ehlo = await cmd(`EHLO ${helo}`, '250');
      if (!secure && config.smtpStartTls) {
        await cmd('STARTTLS', '220');
        socket.removeListener('data', onData);
        const plain = socket as net.Socket;
        socket = await new Promise<tls.TLSSocket>((res, rej) => {
          const upgraded = tls.connect({ socket: plain, servername: host }, () => res(upgraded));
          upgraded.once('error', rej);
        });
        buffer = ''; lines.length = 0; waiters.length = 0;
        socket.on('data', onData);
        ehlo = await cmd(`EHLO ${helo}`, '250');
      }
      void ehlo;
      if (config.smtpUser) {
        const user = Buffer.from(config.smtpUser).toString('base64');
        const pass = Buffer.from(config.smtpPass).toString('base64');
        try {
          await cmd('AUTH LOGIN', '334');
          await cmd(user, '334');
          await cmd(pass, '235');
        } catch {
          await cmd(`AUTH PLAIN ${Buffer.from(`\0${config.smtpUser}\0${config.smtpPass}`).toString('base64')}`, '235');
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
      socket.write(message + '\r\n');
      const queued = await readReply();
      if (!queued.startsWith('250')) throw new Error(`SMTP DATA -> ${queued.slice(0, 200)}`);
      try { await cmd('QUIT', '221'); } catch { /* already accepted */ }
      done();
    })().catch((err) => fail((err as Error).message));
  });
}
