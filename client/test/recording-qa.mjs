import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askRecording, tokens } from '../src/recording-qa.ts';

// Two fake sessions. Each has its own parts and its own text.
const lesson = {
  sessionId: 'sess-A',
  parts: [{ part: 1, durationMs: 60_000 }, { part: 2, durationMs: 60_000 }],
  text: [
    '[00:10] Hai phân số bằng nhau khi nhân chéo cho cùng kết quả',
    '[00:40] Muốn rút gọn phân số thì chia cả tử và mẫu cho ước chung lớn nhất',
    '[01:30] Bài tập về nhà làm trang mười hai',
    '- Nhắc lại: nộp bài trước thứ Hai',
  ].join('\n'),
};
const other = {
  sessionId: 'sess-B',
  parts: [{ part: 1, durationMs: 60_000 }],
  text: '[00:05] Buổi khác nói về quang hợp ở cây xanh',
};

test('RP-46 an answer is a quoted passage of the open session with its source', () => {
  const hit = askRecording('Khi nào hai phân số bằng nhau?', lesson, 'sess-A');
  assert.ok(hit.ok);
  if (hit.ok) {
    assert.equal(hit.quote, 'Hai phân số bằng nhau khi nhân chéo cho cùng kết quả');
    assert.equal(hit.atMs, 10_000);
    assert.deepEqual(hit.source, { index: 0, offsetMs: 10_000 });
    assert.ok(hit.coverage >= 0.5);
  }
  const second = askRecording('rút gọn phân số bằng cách nào', lesson, 'sess-A');
  assert.ok(second.ok);
  if (second.ok) assert.deepEqual(second.source, { index: 0, offsetMs: 40_000 });
  // a passage without a clock still answers, with no source link
  const plain = askRecording('nộp bài trước thứ Hai', lesson, 'sess-A');
  assert.ok(plain.ok);
  if (plain.ok) { assert.equal(plain.atMs, null); assert.equal(plain.source, null); }
  const late = askRecording('trang mười hai', lesson, 'sess-A');
  assert.ok(late.ok);
  if (late.ok) assert.deepEqual(late.source, { index: 1, offsetMs: 30_000 });
});

test('RP-46 a question the open session cannot support gets no answer, never another session', () => {
  // the topic only exists in sess-B: asking while sess-A is open must not reach it
  const leak = askRecording('quang hợp ở cây xanh', lesson, 'sess-A');
  assert.deepEqual(leak, { ok: false, reason: 'no-basis' });
  assert.equal(askRecording('quang hợp ở cây xanh', other, 'sess-B').ok, true, 'the same question works in its own session');
  // a mismatched session id is refused before any search
  assert.deepEqual(askRecording('phân số', lesson, 'sess-B'), { ok: false, reason: 'cross-session' });
  // empty or stop-word-only questions
  assert.deepEqual(askRecording('   ', lesson, 'sess-A'), { ok: false, reason: 'empty' });
  assert.deepEqual(askRecording('what is the', lesson, 'sess-A'), { ok: false, reason: 'empty' });
  // tokens are lowercased, de-duplicated, and stop words dropped
  assert.deepEqual(tokens('Khi nào HAI phân số bằng nhau?'), ['hai', 'phân', 'số', 'bằng', 'nhau']);
  // the model is pure and single-session: no clock, no network, no second document
  const src = readFileSync(new URL('../src/recording-qa.ts', import.meta.url), 'utf8');
  assert.ok(!/Date\.now|new Date|fetch\s*\(|document\.|window\./.test(src));
  assert.equal((src.match(/SessionDoc/g) ?? []).length >= 1, true);
  assert.ok(!/sessions\s*[:=]/.test(src), 'there is no list of sessions to cross-query');
});

test('RP-46 the question box sits in the admin dialog, asks only the open session, and links its source', () => {
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="summary-qa"') && admin.includes('id="summary-qa-input"') && admin.includes('id="summary-qa-ask"'));
  assert.ok(!index.includes('summary-qa'), 'the meeting page has no question box');
  assert.ok(ai.includes("sessionId: group.parts[0].id, text: saved.text, parts: group.parts"), 'the open session is the only document passed');
  assert.ok(ai.includes('}, group.parts[0].id)'), 'the asked session is the same open session');
  assert.ok(ai.includes("msg(result.reason === 'empty' ? 'qaEmpty' : 'qaNoBasis')"), 'a missing basis is said plainly');
  assert.ok(ai.includes('quote.textContent = result.quote'), 'the answer is a verbatim quote');
  assert.ok(ai.includes('seekRecording?.(group, result.source.index, result.source.offsetMs)'), 'the source opens at its own part and offset');
  assert.ok(!/fetch\s*\(/.test(ai) && !ai.includes('sendBeacon'), 'no model call and no upload');
});
