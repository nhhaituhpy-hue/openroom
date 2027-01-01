import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PAGE_H, PAGE_W, boardPdf, jpegSize, stripJpegMetadata } from '../dist/boardPdf.js';
import { BOARD_IMAGE_MAX_BYTES, BoardStore, normalizeImage } from '../dist/whiteboard.js';

// A minimal JPEG: SOI, APP0, SOF0 (4x2), padding, EOI. Enough to be sniffed.
function tinyJpeg(pad = 120) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x04, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(pad, 0x00), Buffer.from([0xff, 0xd9])]);
}

test('RP-37 a board image is a bounded JPEG placed inside the board', () => {
  const jpeg = tinyJpeg();
  assert.deepEqual(jpegSize(jpeg), { w: 4, h: 2 });
  const ok = normalizeImage({ data: jpeg.toString('base64'), x: 0.1, y: 0.2, w: 0.4, h: 0.3 });
  assert.equal(ok.w, 0.4);
  assert.equal(ok.x, 0.1);
  assert.ok(Math.abs(normalizeImage({ data: jpeg.toString('base64'), x: 0.8, y: 0.2, w: 0.5, h: 0.3 }).w - 0.2) < 1e-9, 'clipped to the right edge');
  assert.equal(normalizeImage({ data: Buffer.from('89504e470d0a1a0a' + '00'.repeat(200), 'hex').toString('base64'), x: 0, y: 0, w: 0.2, h: 0.2 }), null, 'PNG is refused');
  assert.equal(normalizeImage({ data: 'not base64!!', x: 0, y: 0, w: 0.2, h: 0.2 }), null);
  assert.equal(normalizeImage({ data: jpeg.toString('base64'), x: 1.5, y: 0, w: 0.2, h: 0.2 }), null);
  assert.equal(normalizeImage({ data: jpeg.toString('base64'), x: 0, y: 0, w: 0.001, h: 0.2 }), null);
  const huge = Buffer.concat([tinyJpeg(0), Buffer.alloc(BOARD_IMAGE_MAX_BYTES, 0x11)]);
  assert.equal(normalizeImage({ data: huge.toString('base64'), x: 0, y: 0, w: 0.2, h: 0.2 }), null, 'too large');
});

test('RP-37 browser metadata segments are dropped before embedding, the picture is kept', () => {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const icc = Buffer.from([0xff, 0xe2, 0x00, 0x0d, 0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45]);
  const dqt = Buffer.from([0xff, 0xdb, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04]);
  const scan = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xde, 0xad, 0xbe, 0xef, 0xff, 0xd9]);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8]), app0, icc, dqt, scan]);
  const out = stripJpegMetadata(jpeg);
  assert.ok(out.subarray(0, 2).equals(Buffer.from([0xff, 0xd8])));
  assert.ok(!out.includes(Buffer.from('JFIF', 'latin1')), 'the JFIF tag is gone');
  assert.ok(!out.includes(Buffer.from('ICC_PROFILE', 'latin1')), 'the ICC profile is gone');
  assert.ok(out.includes(dqt) && out.includes(scan), 'the picture data is byte-for-byte kept');
  assert.ok(out.length < jpeg.length);
  assert.equal(stripJpegMetadata(Buffer.from('not a jpeg')).toString(), 'not a jpeg');
});

test('RP-37 the exported PDF is well formed and carries the board that is on screen', () => {
  const board = new BoardStore();
  board.draw({ color: '#b4552d', width: 4, points: [[0.1, 0.1], [0.5, 0.5], [0.9, 0.2]] });
  board.drawImage({ data: tinyJpeg().toString('base64'), x: 0.2, y: 0.3, w: 0.4, h: 0.2 });
  const view = board.view();
  assert.equal(view.strokes.length, 1);
  assert.equal(view.images.length, 1);
  const pdf = boardPdf(view);
  const text = pdf.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.ok(text.includes('/Type /Catalog') && text.includes('/Type /Pages') && text.includes('/Type /Page'));
  assert.ok(text.includes(`/MediaBox [0 0 ${PAGE_W} ${PAGE_H}]`));
  assert.ok(text.includes('/Filter /DCTDecode') && text.includes('/Subtype /Image') && text.includes('/Width 4 /Height 2'));
  // strokes are vector paths, the image is drawn with cm/Do
  assert.ok(/1 J 1 j\n[\d.]+ [\d.]+ m\n[\d.]+ [\d.]+ l\n[\d.]+ [\d.]+ l\nS Q/.test(text));
  assert.ok(text.includes('cm /Im0 Do Q'));
  assert.ok(text.includes('/Im0 5 0 R'));
  // startxref points at the xref table
  const at = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1]);
  assert.equal(text.slice(at, at + 4), 'xref');
  const entries = text.slice(at).split('\n').filter((l) => /^\d{10} \d{5} n $/.test(l));
  assert.equal(entries.length, 5, 'catalog, pages, page, content, one image');
  for (const line of entries) {
    const off = Number(line.slice(0, 10));
    assert.ok(/^\d+ 0 obj/.test(text.slice(off, off + 12)), 'every xref offset lands on its object');
  }
  const empty = boardPdf({ strokes: [], images: [] }).toString('latin1');
  assert.ok(empty.includes('/Length') && !empty.includes('/Im0'));
  const src = readFileSync(new URL('../src/boardPdf.ts', import.meta.url), 'utf8');
  assert.ok(!/fetch\s*\(|http\.request|https\.request|undici|import .*node:https?/.test(src), 'the export calls no outside service');
  const api = readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const route = api.slice(api.indexOf("path.endsWith('/board.pdf')") - 80, api.indexOf("path.endsWith('/board.pdf')") + 700);
  assert.ok(route.includes('if (!canHost(s, room)) return sendJson(res, 403'), 'only the host exports');
  assert.ok(route.includes("'Content-Type': 'application/pdf'"));
});
