import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DOC_MAX_BYTES, DOC_MAX_COUNT, checkUpload, docExtension, docMatchesType, safeDocName } from '../dist/documents.js';

const pdf = Buffer.from('%PDF-1.4\n%\u00e2\u00e3\n1 0 obj\n<<>>\nendobj\n', 'latin1');
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('rest')]);

test('RP-34 only allowlisted types whose bytes match are accepted', () => {
  assert.equal(checkUpload('lesson.pdf', pdf).ok, true);
  assert.equal(checkUpload('bang.png', png).ok, true);
  assert.equal(checkUpload('anh.JPG', jpg).ok, true);
  assert.equal(checkUpload('notes.txt', Buffer.from('xin chào\n', 'utf8')).ok, true);
  assert.equal(checkUpload('diem.csv', Buffer.from('ten,diem\nAn,9\n', 'utf8')).ok, true);
  // An HTML or SVG page is never accepted, whatever it is called.
  for (const name of ['page.html', 'page.htm', 'vector.svg', 'run.js', 'app.exe', 'noext']) {
    assert.equal(checkUpload(name, Buffer.from('<html><script>alert(1)</script>', 'utf8')).ok, false, `${name} refused`);
  }
  assert.equal(checkUpload('fake.pdf', Buffer.from('<html>not a pdf</html>', 'utf8')).error, 'type-mismatch');
  assert.equal(checkUpload('fake.png', Buffer.from('plain text', 'utf8')).error, 'type-mismatch');
  assert.equal(checkUpload('fake.jpg', png).error, 'type-mismatch');
  assert.equal(checkUpload('empty.txt', Buffer.alloc(0)).error, 'empty');
  assert.equal(checkUpload('big.txt', Buffer.alloc(DOC_MAX_BYTES + 1, 0x61)).error, 'too-large');
  assert.equal(checkUpload('binary.txt', Buffer.from([0x61, 0x00, 0x62])).error, 'type-mismatch', 'NUL in a text file is refused');
  assert.equal(docExtension('a.PDF'), 'pdf');
  assert.equal(docExtension('a.pdf.exe'), null, 'only the last extension counts, and exe is not allowed');
  assert.equal(docExtension('a'), null);
  assert.equal(docMatchesType('pdf', Buffer.from('%PDF-')), true);
});

test('RP-34 the stored name is only a label and every download is an attachment', () => {
  assert.equal(safeDocName('../../etc/passwd.txt'), 'passwd.txt');
  assert.equal(safeDocName('C:\\Users\\x\\bai.txt'), 'bai.txt');
  assert.equal(safeDocName('   '), 'document');
  assert.equal(safeDocName('a"b<c>|d?e*f:g.txt'), 'a b c d e f g.txt');
  assert.ok(DOC_MAX_COUNT >= 1 && DOC_MAX_COUNT <= 50);
  const src = readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const start = src.indexOf('RP-34/35: private documents');
  const block = src.slice(start, src.indexOf("if (method === 'DELETE' && path.startsWith('/api/rooms/'))"));
  assert.ok(block.includes("if (!s) return sendJson(res, 401"), 'a session is required');
  assert.ok(block.includes('if (!canHost(s, room)) return sendJson(res, 403'), 'and the host of this room, on upload and on every download');
  assert.ok(block.includes("'Content-Type': 'application/octet-stream'"), 'never the uploaded type');
  assert.ok(block.includes('attachment; filename='), 'always a download');
  assert.ok(block.includes("'X-Content-Type-Options': 'nosniff'"));
  assert.ok(block.includes('sandbox; default-src'), 'the response is sandboxed');
  assert.ok(block.includes("'Cache-Control': 'no-store'"));
  assert.ok(!block.includes('text/html'), 'an HTML type is never served');
  const store = readFileSync(new URL('../src/docStore.ts', import.meta.url), 'utf8');
  assert.ok(!/\.name\b|uploadedName/.test(store), 'the file path is built from ids only, never the uploaded name');
});
