#!/usr/bin/env node
// Classroom simulator for reviewing the meeting UI with a full room.
//
// Fills one room with:
//   - LISTENERS socket.io guests (no media) — they populate the roster,
//   - CAMERAS headless-Chromium guests with a drawn "camera" and a looping
//     speech-like WAV as the microphone, who raise their hand and wait for the
//     host. (Chromium's built-in fake mic is a short beep twice a second; its
//     average level is below the SFU's speaking threshold, so nobody would
//     ever be detected as speaking.)
//   - optionally the host itself, in an already running desktop Chromium
//     (HOST_PORT = its --remote-debugging-port), so the real GUI can be watched.
//
// It then stays up and takes commands on http://127.0.0.1:CONTROL_PORT:
//   POST /eval  {who, js}                 run JS in a participant's page
//   POST /cdp   {who, method, params}     raw DevTools call for that page
//   POST /shot  {who, path}               save a PNG of that page
//   POST /open  {name, width, height, mobile, media}   add a browser guest
//   POST /speak {who: [..]}               unmute exactly these camera guests
//   POST /hands {n}                       n more listeners raise their hand
//   POST /leave {n}                       n listeners leave
//   GET  /state
// `who` is "host", a camera index (0-based) or the id returned by /open.
//
// Needs a dev server (LOG_OTP=1) because it logs in with the OTP debug code.
//
//   URL=http://127.0.0.1 EMAIL=teacher@example.com LISTENERS=300 CAMERAS=7 \
//   HOST_PORT=9222 node classroom-sim.mjs

import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://127.0.0.1';
const EMAIL = process.env.EMAIL || '';
const ROOM_NAME = process.env.ROOM_NAME || 'Lớp CNS 12A — Nguyên lý DVOR/DME';
const LISTENERS = Number(process.env.LISTENERS || 60);
const CAMERAS = Number(process.env.CAMERAS || 5);
const HANDS = Number(process.env.HANDS || 0);
const HOST_PORT = Number(process.env.HOST_PORT || 0);
const CONTROL_PORT = Number(process.env.CONTROL_PORT || 9400);
const CHROME = process.env.CHROME || 'chromium';
const CHROME_PORT = Number(process.env.CHROME_PORT || 9333);
const UI_LANG = process.env.UI_LANG || 'vi';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- names -----------------------------------------------------------------

const SUR = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý'];
const MID = ['Văn', 'Thị', 'Minh', 'Ngọc', 'Quốc', 'Thanh', 'Đức', 'Hữu', 'Thu', 'Gia', 'Anh', 'Xuân'];
const GIV = ['An', 'Bình', 'Châu', 'Dũng', 'Giang', 'Hà', 'Hải', 'Hạnh', 'Hiếu', 'Hương', 'Khánh', 'Lan', 'Linh', 'Long', 'Mai', 'Nam', 'Nga', 'Nguyệt', 'Phúc', 'Quân', 'Sơn', 'Tâm', 'Thảo', 'Trang', 'Tú', 'Tuấn', 'Vy', 'Yến'];
const nameAt = (i) => `${SUR[(i * 7) % SUR.length]} ${MID[(i * 5 + 3) % MID.length]} ${GIV[(i * 11 + 1) % GIV.length]}`;

// ---- DevTools --------------------------------------------------------------

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.seq = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error(`cannot connect to ${url}`));
    });
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

async function browserAt(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const cdp = new Cdp(v.webSocketDebuggerUrl);
      await cdp.ready;
      return cdp;
    } catch {
      await sleep(250);
    }
  }
  throw new Error(`no browser on port ${port}`);
}

async function evaluate(page, js) {
  const r = await page.cdp('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function waitFor(page, js, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (await evaluate(page, js)) return;
    } catch {
      /* page still loading */
    }
    await sleep(200);
  }
  throw new Error(`timeout waiting for: ${js}`);
}

// Runs inside each simulated browser: the camera is a drawn head-and-shoulders
// figure (so tiles differ), the microphone is Chromium's fake capture device
// fed from VOICE_WAV (a real capture path, so the SFU sees audio levels), and
// a screen share is a drawn slide.
function fakeMedia(seed) {
  const hue = (seed * 47) % 360;
  const stream = (w, h, fps, draw) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    let n = 0;
    const tick = () => draw(g, w, h, n++);
    tick();
    setInterval(tick, 1000 / fps);
    return c.captureStream(fps);
  };
  const face = (g, w, h, n) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, `hsl(${hue} 28% 34%)`);
    bg.addColorStop(1, `hsl(${(hue + 40) % 360} 32% 18%)`);
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const sway = Math.sin(n / 9) * w * 0.012;
    const nod = Math.sin(n / 14) * h * 0.012;
    g.fillStyle = `hsl(${hue} 24% 58%)`;
    g.beginPath();
    g.ellipse(w / 2 + sway, h * 1.1, w * 0.3, h * 0.44, 0, 0, 7);
    g.fill();
    g.fillStyle = `hsl(${(hue + 20) % 360} 34% 74%)`;
    g.beginPath();
    g.arc(w / 2 + sway, h * 0.42 + nod, h * 0.2, 0, 7);
    g.fill();
  };
  const slide = (g, w, h, n) => {
    g.fillStyle = '#fbf7ee';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#b4500b';
    g.fillRect(0, 0, 18, h);
    g.fillStyle = '#2a2017';
    g.font = '600 46px sans-serif';
    g.fillText('Bài 4 — Nguyên lý hoạt động của DVOR', 80, 130);
    g.font = '32px sans-serif';
    ['Tín hiệu chuẩn 30 Hz điều biên', 'Tín hiệu biến thiên 30 Hz điều tần (hiệu ứng Doppler)', 'Máy thu so pha hai tín hiệu để suy ra phương vị', 'Sai số cho phép và các nguồn nhiễu thường gặp'].forEach(
      (line, i) => {
        g.fillStyle = '#b4500b';
        g.fillRect(84, 214 + i * 74, 12, 12);
        g.fillStyle = '#3c2f1d';
        g.fillText(line, 120, 230 + i * 74);
      },
    );
    const cx = w - 230;
    const cy = h - 220;
    g.strokeStyle = '#c4b089';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, 130, 0, 7);
    g.stroke();
    const a = n / 6;
    g.strokeStyle = '#b4500b';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(cx + Math.cos(a) * 130, cy + Math.sin(a) * 130);
    g.stroke();
    g.fillStyle = '#8a7a62';
    g.font = '24px sans-serif';
    g.fillText('4 / 18', w - 120, h - 40);
  };
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    const out = new MediaStream();
    if (c && c.audio) (await real({ audio: true })).getAudioTracks().forEach((t) => out.addTrack(t));
    if (c && c.video) stream(640, 360, 12, face).getVideoTracks().forEach((t) => out.addTrack(t));
    return out;
  };
  navigator.mediaDevices.getDisplayMedia = async () => stream(1280, 720, 5, slide);
}

const prelude = (seed, media) =>
  `try { localStorage.setItem('openroom:lang', ${JSON.stringify(UI_LANG)}); } catch {}` +
  (media ? `;(${fakeMedia})(${seed});` : '');

const IN_MEETING = `!document.querySelector('#meeting-screen').classList.contains('hidden')`;

// ---- room ------------------------------------------------------------------

let cookie = '';
async function api(path, body) {
  const r = await fetch(`${URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new globalThis.URL(URL).origin, 'X-OpenRoom': '1', cookie },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${path} failed (${r.status})`);
  if (path === '/api/auth/verify-otp') cookie = r.headers.get('set-cookie')?.split(';')[0];
  return r.json();
}

async function createRoom() {
  if (process.env.INVITE) return process.env.INVITE;
  if (!EMAIL) throw new Error('set EMAIL (a host address on an allowed domain) or INVITE');
  const otp = await api('/api/auth/request-otp', { email: EMAIL });
  if (!otp.debugCode) throw new Error('no debug OTP — run an isolated server with LOG_OTP=1');
  await api('/api/auth/verify-otp', { email: EMAIL, code: otp.debugCode });
  if (!cookie) throw new Error('login failed');
  const room = await api('/api/rooms', { name: ROOM_NAME });
  if (!room.inviteCode) throw new Error('room creation failed');
  return room.inviteCode;
}

// ---- main ------------------------------------------------------------------

const invite = await createRoom();
log(`room invite ${invite}`);

const pages = new Map(); // who -> page
const listeners = [];
let chrome = null;
let simBrowser = null;

/** 3 s of syllable-shaped tone at about -14 dBFS, 48 kHz mono 16-bit. */
function writeVoiceWav(path) {
  const rate = 48000;
  const n = rate * 3;
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const syllable = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t);
    const pitch = 150 + 30 * Math.sin(2 * Math.PI * 0.7 * t);
    const v = Math.sin(2 * Math.PI * pitch * t) + 0.5 * Math.sin(2 * Math.PI * pitch * 2 * t) + 0.25 * Math.sin(2 * Math.PI * pitch * 3 * t);
    pcm.writeInt16LE(Math.round(v * syllable * 0.11 * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path, Buffer.concat([head, pcm]));
}

async function simBrowserReady() {
  if (simBrowser) return simBrowser;
  const dir = `/tmp/openroom-sim-${process.pid}`;
  fs.mkdirSync(dir, { recursive: true });
  const wav = `${dir}/voice.wav`;
  writeVoiceWav(wav);
  chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--no-sandbox',
      `--remote-debugging-port=${CHROME_PORT}`,
      `--user-data-dir=${dir}`,
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${wav}`,
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  simBrowser = await browserAt(CHROME_PORT);
  return simBrowser;
}

async function openGuest(who, { name, seed = 1, width = 1280, height = 720, mobile = false, media = true }) {
  const b = await simBrowserReady();
  const { browserContextId } = await b.send('Target.createBrowserContext');
  const { targetId } = await b.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await b.send('Target.attachToTarget', { targetId, flatten: true });
  const page = { who, name, cdp: (m, p) => b.send(m, p, sessionId) };
  await page.cdp('Page.enable');
  await page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  if (mobile) await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: prelude(seed, media) });
  await page.cdp('Page.navigate', { url: `${URL}/?invite=${invite}` });
  await waitFor(page, `document.querySelector('#guest-code')?.value === ${JSON.stringify(invite)}`);
  await evaluate(page, `document.querySelector('#guest-name').value = ${JSON.stringify(name)}; document.querySelector('#guest-join').click()`);
  await waitFor(page, IN_MEETING);
  pages.set(String(who), page);
  return page;
}

async function attachHost() {
  const b = await browserAt(HOST_PORT);
  const { targetInfos } = await b.send('Target.getTargets');
  const target = targetInfos.find((x) => x.type === 'page');
  if (!target) throw new Error('host browser has no page');
  const { sessionId } = await b.send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const page = { who: 'host', name: EMAIL, cdp: (m, p) => b.send(m, p, sessionId) };
  await page.cdp('Page.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', { source: prelude(3, true) });
  await page.cdp('Page.navigate', { url: `${URL}/` });
  await waitFor(page, `!!document.querySelector('#guest-code')`);
  if (cookie) {
    const [name, value] = cookie.split('=');
    const result = await page.cdp('Network.setCookie', {
      name, value, url: URL, path: '/', secure: true, httpOnly: true, sameSite: 'Strict',
    });
    if (!result.success) throw new Error('could not set host cookie');
  }
  await page.cdp('Page.navigate', { url: `${URL}/?invite=${invite}` });
  await waitFor(page, IN_MEETING);
  pages.set('host', page);
}

function joinListener(name) {
  return new Promise((resolve) => {
    const socket = io(URL, { transports: ['websocket'], reconnection: false });
    const fail = setTimeout(() => resolve(false), 10000);
    socket.on('connect', () => {
      socket.emit('join', { inviteCode: invite, displayName: name, role: 'guest' }, (r) => {
        clearTimeout(fail);
        if (r?.ok) listeners.push({ socket, name, hand: false });
        resolve(!!r?.ok);
      });
    });
    socket.on('connect_error', () => resolve(false));
  });
}

function raiseHands(n) {
  const waiting = listeners.filter((l) => !l.hand).slice(0, n);
  waiting.forEach((l, i) => {
    l.hand = true;
    setTimeout(() => l.socket.emit('raise-hand'), i * 150);
  });
  return waiting.length;
}

if (HOST_PORT) {
  await attachHost();
  log('host joined');
}

for (let i = 0; i < CAMERAS; i++) {
  const page = await openGuest(i, { name: nameAt(i + 1), seed: i + 5 });
  await evaluate(page, `document.querySelector('#raise-hand-btn').click()`);
  log(`camera guest ${i} "${page.name}" joined and raised hand`);
}

let joined = 0;
for (let i = 0; i < LISTENERS; i += 25) {
  const batch = [];
  for (let j = i; j < Math.min(i + 25, LISTENERS); j++) batch.push(joinListener(nameAt(j + 40)));
  joined += (await Promise.all(batch)).filter(Boolean).length;
}
log(`${joined}/${LISTENERS} listeners joined`);
if (HANDS) log(`${raiseHands(HANDS)} listeners raised hand`);

// ---- control ---------------------------------------------------------------

const routes = {
  async eval({ who, js }) {
    return evaluate(pageOf(who), js);
  },
  async cdp({ who, method, params }) {
    return pageOf(who).cdp(method, params ?? {});
  },
  async shot({ who, path }) {
    const { data } = await pageOf(who).cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path, Buffer.from(data, 'base64'));
    return path;
  },
  async open(opts) {
    const who = opts.who ?? `g${pages.size}`;
    await openGuest(who, opts);
    return who;
  },
  async speak({ who }) {
    const on = new Set((who ?? []).map(String));
    for (const [id, page] of pages) {
      if (id === 'host') continue;
      await evaluate(
        page,
        `(() => { const b = document.querySelector('#mic-btn'); if (!b || b.classList.contains('hidden')) return; if (b.classList.contains('off') === ${on.has(id)}) b.click(); })()`,
      ).catch(() => {});
    }
    return [...on];
  },
  async hands({ n }) {
    return raiseHands(n ?? 1);
  },
  async leave({ n }) {
    const gone = listeners.splice(0, n ?? 1);
    gone.forEach((l) => l.socket.close());
    return gone.length;
  },
  async state() {
    return { invite, pages: [...pages.entries()].map(([who, p]) => ({ who, name: p.name })), listeners: listeners.length };
  },
};

function pageOf(who) {
  const page = pages.get(String(who));
  if (!page) throw new Error(`unknown participant "${who}"`);
  return page;
}

http
  .createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const route = routes[(req.url ?? '/').slice(1)];
    try {
      if (!route) throw new Error('unknown route');
      const result = await route(raw ? JSON.parse(raw) : {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result }));
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  })
  .listen(CONTROL_PORT, '127.0.0.1', () => log(`READY — control on http://127.0.0.1:${CONTROL_PORT}`));

const stop = () => {
  chrome?.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
