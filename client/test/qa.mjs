import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-19 the Q&A panel asks questions and offers the answered toggle to a host only', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<section id="qa-panel" class="qa-panel hidden">/);
  for (const id of ['qa-title', 'qa-form', 'qa-input', 'qa-send', 'qa-list']) assert.ok(html.includes(`id="${id}"`), id);
  const setup = main.slice(main.indexOf('private setupQa('), main.indexOf('private renderQuestions('));
  assert.ok(setup.includes("this.socket.emit('question:add', { text })"));
  assert.ok(setup.includes('event.preventDefault()'));
  assert.ok(setup.includes("if (input) input.value = ''"), 'the box clears after sending');
  const render = main.slice(main.indexOf('private renderQuestions('), main.indexOf('private async toggleMic('));
  assert.ok(render.includes("if (this.selfRole === 'host') {"), 'only a host is shown the toggle');
  assert.ok(render.includes("this.socket.emit('question:answer', { id: item.id, answered: !item.answered })"));
  assert.ok(render.includes('text.textContent = item.text'), 'question text is inserted as text, never as markup');
  assert.ok(main.includes("this.socket.on('questions', (list: QaItem[]) => this.renderQuestions(list))"));
  const i18n = read('../src/i18n.ts');
  for (const key of ['qa.title', 'qa.placeholder', 'qa.send', 'qa.answered', 'qa.mark', 'qa.unmark']) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
  }
});
