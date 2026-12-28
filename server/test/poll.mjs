import test from 'node:test';
import assert from 'node:assert/strict';
import { PollStore } from '../dist/poll.js';

test('RP-21 only a host opens a poll, with 2–4 distinct options', () => {
  const store = new PollStore();
  assert.equal(store.open('guest', 'Lunch?', ['A', 'B']), undefined, 'a guest cannot open a poll');
  assert.equal(store.open('host', 'Lunch?', ['only one']), undefined);
  assert.equal(store.open('host', 'Lunch?', ['A', 'B', 'C', 'D', 'E']), undefined);
  assert.equal(store.open('host', 'Lunch?', ['A', 'a']), undefined, 'duplicates are refused');
  assert.equal(store.open('host', '   ', ['A', 'B']), undefined);
  const poll = store.open('host', '  Lunch?  ', ['Pho', 'Bun'], 500);
  assert.equal(poll.question, 'Lunch?');
  assert.equal(poll.options.length, 2);
  assert.equal(poll.open, true);
  assert.equal(store.open('host', 'Again?', ['A', 'B']), undefined, 'one open poll at a time');
});

test('RP-21 one ballot per peer, a change replaces it, results follow the ballots', () => {
  const store = new PollStore();
  const poll = store.open('host', 'Lunch?', ['Pho', 'Bun']);
  const [pho, bun] = poll.options;
  assert.equal(store.vote('nope', 'p1'), false, 'unknown option refused');
  assert.equal(store.vote(pho.id, 'p1'), true);
  assert.equal(store.vote(pho.id, 'p1'), true);
  assert.deepEqual(store.view().options.map((o) => o.votes), [1, 0], 'the same peer cannot vote twice');
  store.vote(bun.id, 'p1');
  assert.deepEqual(store.view().options.map((o) => o.votes), [0, 1], 'a change replaces the earlier choice');
  store.vote(pho.id, 'p2');
  assert.deepEqual(store.view().options.map((o) => o.votes), [1, 1]);
  assert.equal(store.myVote('p1'), bun.id);
});

test('RP-21 only a host closes a poll and a closed poll takes no votes', () => {
  const store = new PollStore();
  const poll = store.open('host', 'Lunch?', ['Pho', 'Bun']);
  assert.equal(store.close('guest'), false);
  assert.equal(store.view().open, true);
  assert.equal(store.close('host'), true);
  assert.equal(store.view().open, false);
  assert.equal(store.vote(poll.options[0].id, 'p1'), false, 'a closed poll refuses votes');
  assert.equal(store.close('host'), false);
  assert.ok(store.open('host', 'Next?', ['A', 'B']), 'a host can open a new poll after closing the old one');
});
