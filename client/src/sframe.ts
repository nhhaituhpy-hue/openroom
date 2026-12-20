// RFC 9605 §§4.3–4.4, suite 0x0004. Web Crypto owns HKDF and AEAD.
type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = new TextEncoder();
const concat = (...parts: Bytes[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
};
function u64(n: bigint): Bytes {
  if (n < 0n || n >= 1n << 64n) throw Error('SFrame integer out of range');
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, n);
  return bytes;
}
function compact(n: bigint): [number, Bytes] {
  const bytes = u64(n);
  if (n < 8n) return [Number(n), new Uint8Array()];
  const tail = bytes.subarray(bytes.findIndex(x => x !== 0));
  return [7 + tail.length, tail];
}
function header(kid: bigint, counter: bigint) {
  const [k, key] = compact(kid), [c, ctr] = compact(counter);
  return concat(Uint8Array.of(k << 4 | c), key, ctr);
}
function parse(frame: Bytes) {
  let at = 1;
  function field(code: number) {
    if (code < 8) return BigInt(code);
    let n = 0n;
    for (let i = 7; i < code; i++) n = n * 256n + BigInt(frame[at++]);
    if (compact(n)[0] !== code) throw Error('Noncanonical SFrame');
    return n;
  }
  const kid = field(frame[0] >> 4), counter = field(frame[0] & 15);
  if (frame.length < at + 16) throw Error('Short SFrame');
  return { kid, counter, at };
}

async function hkdf(base: Bytes, info: Bytes, size: number) {
  const key = await crypto.subtle.importKey('raw', base, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info,
  }, key, size * 8));
}
export async function derive(base: Bytes, kid: bigint) {
  const label = (what: string) => concat(utf8.encode(`SFrame 1.0 Secret ${what} `), u64(kid), Uint8Array.of(0, 4));
  const key = await crypto.subtle.importKey('raw', await hkdf(base, label('key'), 16), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const salt = await hkdf(base, label('salt'), 12);
  return { kid, key, salt };
}
type Keys = Awaited<ReturnType<typeof derive>>;
function params(keys: Keys, counter: bigint, hdr: Bytes, metadata: Bytes) {
  const iv = keys.salt.slice();
  u64(counter).forEach((byte, i) => { iv[i + 4] ^= byte; });
  return { name: 'AES-GCM', iv, additionalData: concat(hdr, metadata) };
}
export async function seal(keys: Keys, counter: bigint, metadata: Bytes, plain: Bytes) {
  const hdr = header(keys.kid, counter);
  const ct = await crypto.subtle.encrypt(params(keys, counter, hdr, metadata), keys.key, plain);
  return concat(hdr, new Uint8Array(ct));
}
export async function open(keys: Keys, metadata: Bytes, frame: Bytes) {
  const { kid, counter, at } = parse(frame);
  if (kid !== keys.kid) throw Error('Unexpected KID');
  const opts = params(keys, counter, frame.subarray(0, at), metadata);
  return new Uint8Array(await crypto.subtle.decrypt(opts, keys.key, frame.subarray(at)));
}
// Each meeting gets a fresh random key. Only the commitment goes to signaling.
const hex = (bytes: Bytes) => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
export function generateKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}
export async function roomKey(text: string) {
  const raw = Uint8Array.from(atob(text), c => c.charCodeAt(0));
  if (raw.length !== 32) throw Error('Invalid key');
  const deriveLabel = (s: string) => hkdf(raw, utf8.encode('OpenRoom v1 ' + s), 32);
  const check = hex(await deriveLabel('commitment'));
  const code = hex(await deriveLabel('compare')).slice(0, 16).match(/.{4}/g)!.join(' ');
  return { check, code, base: await deriveLabel('media') };
}

export type Context = { base: Bytes; peer: string; source: 'mic' | 'webcam' | 'screen' };
// RTP packetizers require Opus TOC / VP8 frame headers. Authenticate them as
// metadata, along with the socket identity and source, not the rewritten SSRC.
function split(ctx: Context, data: Bytes, type: string) {
  const size = ctx.source === 'mic' ? 1 : type === 'key' ? 10 : 3;
  if (data.length < size) throw Error('Short frame');
  const prefix = data.subarray(0, size);
  const metadata = concat(utf8.encode(JSON.stringify([ctx.peer, ctx.source])), prefix);
  return { prefix, metadata, payload: data.subarray(size) };
}
function streamBase(ctx: Context) {
  return hkdf(ctx.base, utf8.encode(JSON.stringify([ctx.peer, ctx.source])), 16);
}
export function encoder(ctx: Context) {
  const kid = crypto.getRandomValues(new BigUint64Array(1))[0];
  const keys = streamBase(ctx).then(base => derive(base, kid));
  let counter = 0n;
  return async (data: Bytes, type: string) => {
    // Chromium may report a zero-byte Opus frame during discontinuous transmission.
    if (ctx.source === 'mic' && !data.length) return undefined;
    if (counter >= 1n << 32n) throw Error('Rotate stream');
    const { prefix, metadata, payload } = split(ctx, data, type);
    return concat(prefix, await seal(await keys, counter++, metadata, payload));
  };
}
export type Replay = Map<string, { high: bigint; seen: bigint }>;
export function decoder(ctx: Context, replay: Replay) {
  const base = streamBase(ctx);
  let keys: Keys | undefined;
  return async (data: Bytes, type: string) => {
    const { prefix, metadata, payload } = split(ctx, data, type);
    const { kid, counter } = parse(payload);
    if (keys?.kid !== kid) keys = await derive(await base, kid);
    const plain = await open(keys, metadata, payload);
    // Only advance on authenticated frames. Share state across re-subscriptions.
    const id = JSON.stringify([ctx.peer, ctx.source, String(kid)]);
    const window = replay.get(id) ?? { high: 0n, seen: 0n };
    if (counter > window.high) {
      const skip = counter - window.high;
      window.seen = skip >= 128n ? 0n : BigInt.asUintN(128, window.seen << skip);
      window.high = counter;
    }
    const delta = window.high - counter;
    if (delta >= 128n || (window.seen & (1n << delta))) throw Error('Replay');
    window.seen |= 1n << delta;
    replay.set(id, window);
    return concat(prefix, plain);
  };
}
