import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approveQuestion, extractQuestions, publishedQuestions, questionsText } from '../src/review-model.ts';

// A trial draft of a lesson summary: some questions have no answer written yet.
const draft = [
  '# Tóm tắt bài học',
  '## Ý chính',
  '- Phân số bằng nhau khi nhân chéo bằng nhau.',
  '## Review questions',
  '1. Hai phân số bằng nhau khi nào?',
  '- Vì sao phải rút gọn phân số?',
  '## Ghi chú',
  '- Ghi chú thêm về bài học.',
].join('\n');

test('RP-45 questions come from the lesson draft, with no answer at all', () => {
  const items = extractQuestions(draft);
  assert.deepEqual(items.map((q) => q.prompt), ['Hai phân số bằng nhau khi nào?', 'Vì sao phải rút gọn phân số?']);
  assert.ok(items.every((q) => q.answer === null), 'a draft never carries an answer');
  assert.deepEqual(items.map((q) => q.id), ['q1', 'q2']);
  // a bullet question outside the section still counts; a plain line does not
  assert.deepEqual(extractQuestions('- Ai đã phát minh ra số 0?').map((q) => q.prompt), ['Ai đã phát minh ra số 0?']);
  assert.deepEqual(extractQuestions('Đây là câu hỏi không có gạch đầu dòng?'), []);
  assert.deepEqual(extractQuestions('## Câu hỏi\n- Vì sao?'), [{ id: 'q1', prompt: 'Vì sao?', answer: null }]);
  assert.deepEqual(extractQuestions('## Câu hỏi\n- Vì sao?\n- Vì sao?').length, 1, 'duplicates collapse');
  const src = readFileSync(new URL('../src/review-model.ts', import.meta.url), 'utf8');
  assert.ok(!/fetch\s*\(|Date\.now|new Date|document\.|window\./.test(src));
});

test('RP-45 a question is published only after a named reviewer writes the answer', () => {
  const [first, second] = extractQuestions(draft);
  assert.deepEqual(approveQuestion(first, { by: 'Review', answer: '  ', now: 1 }), { ok: false, reason: 'no-answer' });
  assert.deepEqual(approveQuestion(first, { by: ' ', answer: 'Khi nhân chéo bằng nhau.', now: 1 }), { ok: false, reason: 'no-approver' });
  const ok = approveQuestion(first, { by: 'Review', answer: 'Khi nhân chéo bằng nhau.', now: 1_700_000_000_000 });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.item.answer, 'Khi nhân chéo bằng nhau.');
    assert.equal(ok.item.approvedBy, 'Review');
  }
  const published = ok.ok ? [ok.item] : [];
  assert.equal(publishedQuestions(published).length, 1, 'the approved one is visible');
  const empty = { id: 'q9', prompt: 'Không có đáp án?', answer: '', approvedBy: 'Review', approvedAt: 1 };
  assert.equal(publishedQuestions([...published, empty]).length, 1, 'an empty answer is never published');
  assert.equal(questionsText(published), `${first.prompt}\nKhi nhân chéo bằng nhau.`);
  // the second question was never approved, so it is not in the published set or the export
  assert.ok(!questionsText(published).includes(second.prompt));
  assert.equal(questionsText([]), '');
});

test('RP-45 the review section is admin-only, lesson-only, and publishes only on an explicit approval', () => {
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="summary-review"') && admin.includes('id="summary-review-list"'));
  assert.ok(!index.includes('summary-review'), 'the meeting page has no review questions');
  assert.ok(ai.includes("saved.kind === 'lesson'"), 'only a lesson summary shows review questions');
  assert.ok(ai.includes('extractQuestions(saved.text)'));
  assert.ok(ai.includes('approveQuestion(draft, { by: by.value, answer: answer.value, now: Date.now() })'));
  assert.ok(ai.includes('approvedQuestions.push(result.item)'), 'publishing happens only inside the approval handler');
  assert.ok(ai.includes("answer.rows = 2"), 'the answer box starts empty and is typed by the reviewer');
  assert.ok(!ai.includes('draft.answer') && !/answer\.value\s*=\s*['"`]/.test(ai), 'no answer is prefilled');
  assert.ok(ai.includes('navigator.clipboard?.writeText(text)'), 'the published list is copied locally');
  assert.ok(!/fetch\s*\(/.test(ai) && !ai.includes('sendBeacon') && !ai.includes('XMLHttpRequest'));
});
