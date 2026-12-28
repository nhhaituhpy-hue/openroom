import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { actionsText, confirmAction, confirmedOnly, extractActions } from '../src/actions-model.ts';

// A draft with missing fields: one item has no owner, one has neither owner nor due.
const draft = [
  '# Tóm tắt cuộc họp',
  '## Ý chính',
  '- Đã chốt lịch học kỳ',
  '## Actions',
  '- Gửi tài liệu trước thứ Sáu',
  '- Mở lớp bổ trợ',
  '- [ ] Chốt danh sách thi',
  '## Khác',
  '- Không phải việc cần làm',
].join('\n');

test('RP-44 action items come from the draft only, with owner and due left missing', () => {
  const items = extractActions(draft);
  assert.deepEqual(items.map((i) => i.text), ['Gửi tài liệu trước thứ Sáu', 'Mở lớp bổ trợ', 'Chốt danh sách thi']);
  assert.ok(items.every((i) => i.owner === null && i.due === null), 'no owner or due date is invented');
  assert.ok(items.every((i) => i.missing.join(',') === 'owner,due'), 'both fields are reported missing');
  assert.deepEqual(items.map((i) => i.id), ['a1', 'a2', 'a3']);
  assert.ok(!items.some((i) => i.text.includes('Không phải việc cần làm')), 'only the actions section and checkboxes');
  // Vietnamese heading works too, duplicates collapse, plain text yields nothing
  assert.deepEqual(extractActions('## Việc cần làm\n- Một\n- Một').map((i) => i.text), ['Một']);
  assert.deepEqual(extractActions('Chỉ có đoạn văn, không có việc.'), []);
  // nothing in the model may reach the network or a clock
  const src = readFileSync(new URL('../src/actions-model.ts', import.meta.url), 'utf8');
  assert.ok(!/fetch\s*\(|Date\.now|new Date|document\.|window\./.test(src));
});

test('RP-44 only a named person confirms, and an empty or malformed field never becomes a guess', () => {
  const [first] = extractActions(draft);
  assert.deepEqual(confirmAction(first, { by: '  ', owner: 'An', now: 1 }), { ok: false, reason: 'no-confirmer' });
  assert.deepEqual(confirmAction(first, { by: 'Review', due: '05/01/2027', now: 1 }), { ok: false, reason: 'bad-due' });
  const ok = confirmAction(first, { by: 'Review', owner: 'An', due: '2027-01-05', now: 1_700_000_000_000 });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.item.owner, 'An');
    assert.equal(ok.item.due, '2027-01-05');
    assert.deepEqual(ok.item.missing, []);
    assert.equal(ok.item.confirmedBy, 'Review');
  }
  const bare = confirmAction(first, { by: 'Review', now: 5 });
  assert.ok(bare.ok);
  if (bare.ok) assert.deepEqual(bare.item.missing, ['owner', 'due'], 'still missing, not filled in');
  assert.deepEqual(confirmedOnly([...(bare.ok ? [bare.item] : [])]), bare.ok ? [bare.item] : []);
  assert.equal(actionsText(bare.ok ? [bare.item] : []), `- ${first.text}`);
  // an unconfirmed draft never reaches the exported list
  assert.equal(actionsText([]), '');
});

test('RP-44 the action list lives in the admin dialog, needs a confirm click, and never calls out', () => {
  const ai = readFileSync(new URL('../src/ai.ts', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="summary-actions"') && admin.includes('id="summary-actions-list"'));
  assert.ok(!index.includes('summary-actions'), 'the meeting page has no action list');
  assert.ok(ai.includes('extractActions(saved.text)'), 'items come from the saved draft');
  assert.ok(ai.includes('confirmAction(draft, { by: by.value, owner: owner.value, due: due.value, now: Date.now() })'), 'only the Confirm click creates a task');
  assert.ok(ai.includes("confirmedActions.push(result.item)"), 'the task exists only after confirmation');
  assert.ok(ai.includes('navigator.clipboard?.writeText(text)'), 'the confirmed list is copied locally');
  // no upload path for action items: the dialog makes no request of its own
  assert.ok(!/fetch\s*\(/.test(ai), 'ai.ts must not send action items anywhere');
  assert.ok(!ai.includes('XMLHttpRequest') && !ai.includes('sendBeacon'));
  // owner and due inputs start empty
  assert.ok(ai.includes("const input = document.createElement('input');") && !ai.includes('input.value = draft.'));
});
