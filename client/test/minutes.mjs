import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMinutes, coverage, locate, parseTime, totalMs } from '../src/minutes-model.ts';

// A fake recording: two 60s parts, so the timeline is 0..120s.
const fake = [{ part: 1, durationMs: 60_000 }, { part: 2, durationMs: 60_000 }];

test('RP-43 a timestamp links only when the source text has it and the fake recording covers it', () => {
  const doc = buildMinutes(['[00:10] Mở đầu cuộc họp', 'Chưa có mốc', '[01:40] Chốt việc', '[05:00] Ngoài bản ghi'].join('\n'), fake);
  assert.equal(doc.segments.length, 3);
  assert.deepEqual(doc.segments[0].source, { index: 0, offsetMs: 10_000 });
  assert.equal(doc.segments[0].text, 'Mở đầu cuộc họp');
  assert.deepEqual(doc.segments[1].source, { index: 1, offsetMs: 40_000 }, 'past the first part lands in the second, 40s in');
  assert.equal(doc.segments[2].source, null);
  assert.equal(doc.segments[2].note, 'beyond', 'a time past the end is not moved somewhere else');
  assert.deepEqual(doc.loose, ['Chưa có mốc'], 'a line without a timestamp is kept as text, never given one');
  assert.deepEqual(doc.warnings, ['beyond']);
  assert.equal(doc.linked, 2);
  assert.equal(totalMs(fake), 120_000);
  // parsing accepts [h:mm:ss] too, and rejects impossible clock values
  assert.deepEqual(parseTime('[1:02:03] x'), { atMs: 3_723_000, text: 'x' });
  assert.equal(parseTime('[00:75] x'), null);
  assert.equal(parseTime('[99:00] x'), null);
  assert.equal(parseTime('00:10 no brackets'), null);
  assert.equal(parseTime('[00:10]'), null, 'an empty label is not a segment with text');
});

test('RP-43 a missing part or an unknown length is warned about, and times after it are not linked', () => {
  // part 2 is missing: nothing after 60s can be placed in the recording
  const hole = [{ part: 1, durationMs: 60_000 }, { part: 3, durationMs: 60_000 }];
  const c1 = coverage(hole);
  assert.deepEqual(c1.spans, [{ index: 0, fromMs: 0, toMs: 60_000 }]);
  assert.equal(c1.broken, true);
  const doc1 = buildMinutes('[00:10] Trong phần 1\n[01:40] Sau chỗ thiếu', hole);
  assert.deepEqual(doc1.segments[0].source, { index: 0, offsetMs: 10_000 });
  assert.equal(doc1.segments[1].source, null);
  assert.equal(doc1.segments[1].note, 'gap');
  assert.ok(doc1.warnings.includes('gap') && doc1.warnings.includes('unlinked'));
  assert.equal(totalMs(hole), null, 'a broken timeline has no known length');

  // an unknown duration breaks it the same way
  const unknown = [{ part: 1, durationMs: 60_000 }, { part: 2 }];
  assert.equal(coverage(unknown).broken, true);
  assert.equal(buildMinutes('[01:30] Sau phần chưa rõ độ dài', unknown).segments[0].note, 'gap');

  // a text with no timestamps at all: nothing is linked and the admin is told
  const plain = buildMinutes('Chỉ có chữ, không có mốc thời gian', fake);
  assert.equal(plain.linked, 0);
  assert.deepEqual(plain.warnings, ['no-timestamps']);
  assert.deepEqual(plain.loose, ['Chỉ có chữ, không có mốc thời gian']);

  // locate never guesses
  assert.equal(locate(-1, fake), null);
  assert.equal(locate(120_000, fake), null, 'the end is exclusive');
  assert.deepEqual(locate(60_000, fake), { index: 1, offsetMs: 0 });
  // the model is pure: no clock, no network, no DOM
  const src = readFileSync(new URL('../src/minutes-model.ts', import.meta.url), 'utf8');
  assert.ok(!/Date\.now|new Date|fetch\s*\(|document\.|window\./.test(src));
});

test('RP-43 minutes live only in the administrator dialog and open the recording at the exact part', () => {
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../src/recording-library.ts', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="summary-minutes"') && admin.includes('id="summary-minutes-list"'), 'only the admin page carries the minutes panel');
  assert.ok(!index.includes('summary-minutes') && !index.includes('summary-dialog'), 'the meeting page never shows minutes');
  assert.ok(ai.includes('buildMinutes(saved.text, group.parts)'), 'minutes are built from the saved text and the real parts');
  assert.ok(ai.includes('seekRecording?.(group, segment.source.index, segment.source.offsetMs)'), 'a click passes the part index and the offset of the source');
  assert.ok(ai.includes('dialog.close()'), 'the dialog gets out of the way of the player');
  assert.ok(ai.includes('setSeek(fn:'), 'the library hands the player over');
  assert.ok(lib.includes('summaries?.setSeek?.('), 'the library wires the seek callback');
  assert.ok(lib.includes('video.currentTime = Math.max(0, offsetMs / 1000)'), 'the player is moved to the offset');
  assert.ok(lib.includes("addEventListener('loadedmetadata', apply, { once: true })"), 'a seek waits for the media instead of being dropped');
  // no new network surface: minutes are computed in the page from what the admin already loaded
  assert.ok(!ai.includes('fetch('), 'the minutes view makes no request of its own');
});
