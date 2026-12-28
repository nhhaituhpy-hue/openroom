import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-21 the poll panel keeps the form for a host and renders counts for everyone', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<section id="poll-panel" class="poll-panel hidden">/);
  for (const id of ['poll-title', 'poll-form', 'poll-question', 'poll-opt-1', 'poll-opt-4', 'poll-open', 'poll-body']) assert.ok(html.includes(`id="${id}"`), id);
  const setup = main.slice(main.indexOf('private setupPoll('), main.indexOf('private renderPoll('));
  assert.ok(setup.includes("if (this.selfRole === 'host') form.classList.remove('hidden')"), 'only a host sees the form');
  assert.ok(setup.includes("if (!text || options.length < 2 || !this.socket?.connected) return;"), 'needs a question and at least two options');
  assert.ok(setup.includes("this.socket.emit('poll:open', { question: text, options })"));
  assert.ok(setup.includes("if (question) question.value = ''"), 'the form clears after opening');
  const render = main.slice(main.indexOf('private renderPoll('), main.indexOf('private async toggleMic('));
  assert.ok(render.includes("head.textContent = poll.question"), 'the question is inserted as text');
  assert.ok(render.includes('button.textContent = `${option.text} · ${option.votes}`'), 'counts come from the server');
  assert.ok(render.includes('button.disabled = !poll.open'), 'a closed poll takes no clicks');
  assert.ok(render.includes("row.className = option.id === mine ? 'poll-option mine' : 'poll-option'"), 'the own ballot is marked');
  assert.ok(render.includes("this.socket.emit('poll:vote', { optionId: option.id })"));
  assert.ok(render.includes("if (this.selfRole === 'host' && poll.open) {"), 'only a host gets the close button');
  assert.ok(main.includes('this.syncPollForm();'), 'the host form appears once the role is known');
  assert.ok(main.includes("this.socket.on('poll', (data: { poll: PollView | null; mine: string | null }) => this.renderPoll(data.poll, data.mine))"));
  assert.ok(!/localStorage/.test(render), 'nothing about the poll is kept locally');
  const i18n = read('../src/i18n.ts');
  for (const key of ['poll.title', 'poll.question', 'poll.option', 'poll.open', 'poll.close', 'poll.none', 'poll.closed']) {
    assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
  }
});
