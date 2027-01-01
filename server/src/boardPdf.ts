// RP-37: export the board that is on screen to a PDF. Strokes are written as
// vector paths and images are embedded as JPEG (DCTDecode), so the file opens
// in any reader and nothing is fetched from outside.
import type { BoardImage, Stroke } from './whiteboard.js';

export const PAGE_W = 842;
export const PAGE_H = 595;

export function jpegSize(bytes: Buffer): { w: number; h: number } | null {
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { h: bytes.readUInt16BE(i + 5), w: bytes.readUInt16BE(i + 7) };
    }
    const len = bytes.readUInt16BE(i + 2);
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

// Browsers tag a canvas JPEG with JFIF, an ICC profile and Adobe markers;
// several readers (poppler among them) then draw the image blank. Dropping
// those metadata segments before embedding leaves a plain JFIF-free JPEG that
// every reader decodes — the picture itself is untouched.
export function stripJpegMetadata(bytes: Buffer): Buffer {
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) return bytes;
  const out: Buffer[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xda || marker === 0xd9) { out.push(bytes.subarray(i)); return Buffer.concat(out); }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { out.push(bytes.subarray(i, i + 2)); i += 2; continue; }
    const len = bytes.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > bytes.length) return bytes;
    if (marker >= 0xe0 && marker <= 0xef || marker === 0xfe) { i += 2 + len; continue; }
    out.push(bytes.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return bytes;
}

const rgb = (hex: string): [number, number, number] => {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return [0.12, 0.1, 0.09];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
};
const f = (n: number): string => (Math.round(n * 100) / 100).toString();

export function boardPdf(board: { strokes: Stroke[]; images: BoardImage[] }): Buffer {
  const images: { img: BoardImage; bytes: Buffer; w: number; h: number }[] = [];
  for (const img of board.images) {
    const bytes = stripJpegMetadata(Buffer.from(img.data, 'base64'));
    const size = jpegSize(bytes);
    if (size) images.push({ img, bytes, w: size.w, h: size.h });
  }
  const parts: string[] = [];
  parts.push(`1 1 0.96 rg 0 0 ${PAGE_W} ${PAGE_H} re f`);
  for (const stroke of board.strokes) {
    const [r, g, b] = rgb(stroke.color);
    parts.push(`q ${f(r)} ${f(g)} ${f(b)} RG ${f(stroke.width)} w 1 J 1 j`);
    stroke.points.forEach(([x, y], i) => {
      parts.push(`${f(x * PAGE_W)} ${f(PAGE_H - y * PAGE_H)} ${i === 0 ? 'm' : 'l'}`);
    });
    parts.push('S Q');
  }
  images.forEach(({ img, w, h }, i) => {
    parts.push(`q ${f(img.w * PAGE_W)} 0 0 ${f(img.h * PAGE_H)} ${f(img.x * PAGE_W)} ${f(PAGE_H - (img.y + img.h) * PAGE_H)} cm /Im${i} Do Q`);
  });
  const content = parts.join('\n');

  const objects: (Buffer | string)[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const xobj = images.map((_, i) => `/Im${i} ${5 + i} 0 R`).join(' ');
  objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << ${xobj} >> >> /Contents 4 0 R >>`);
  objects.push(Buffer.concat([Buffer.from(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n`, 'latin1'), Buffer.from(content, 'latin1'), Buffer.from('\nendstream', 'latin1')]));
  for (const { bytes, w, h } of images) {
    objects.push(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`, 'latin1'),
      bytes,
      Buffer.from('\nendstream', 'latin1'),
    ]));
  }

  const chunks: Buffer[] = [];
  let offset = 0;
  const push = (data: Buffer | string): void => {
    const buf = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    chunks.push(buf);
    offset += buf.length;
  };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(offset);
    push(`${index + 1} 0 obj\n`);
    push(body);
    push('\nendobj\n');
  });
  const xrefAt = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) xref += `${String(at).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  push(xref);
  return Buffer.concat(chunks);
}
