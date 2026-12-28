import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REACTION_COOLDOWN_MS, REACTION_ICONS, REACTION_SHOW_MS, REACTION_SVG, reactionAllowed, reactionVisible } from '../src/reactions.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-18 a reaction shows for three seconds and can be pressed once per cooldown', () => {
  assert.equal(REACTION_SHOW_MS, 3000);
  assert.equal(REACTION_COOLDOWN_MS, 1500);
  assert.equal(reactionVisible(1000, 1000), true);
  assert.equal(reactionVisible(1000, 3999), true);
  assert.equal(reactionVisible(1000, 4000), false);
  assert.equal(reactionAllowed(0, 10_000), true, 'first press is allowed');
  assert.equal(reactionAllowed(10_000, 10_500), false);
  assert.equal(reactionAllowed(10_000, 11_500), true);
  assert.deepEqual([...REACTION_ICONS], ['heart', 'thumb', 'clap', 'laugh', 'wow', 'question']);
  for (const name of REACTION_ICONS) assert.match(REACTION_SVG[name], /^<path|<circle/, `${name} is an inline SVG`);
});

test('RP-18 the reaction bar uses labelled SVG buttons and never touches the hand queue', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<div id="reactions" class="reactions hidden"><\/div>/);
  assert.match(html, /<div id="reaction-layer" class="reaction-layer" aria-live="polite"><\/div>/);
  const setup = main.slice(main.indexOf('private setupReactions('), main.indexOf('private sendReaction('));
  assert.ok(setup.includes("button.setAttribute('aria-label', t(`react.${name}`))"), 'every icon carries a label');
  assert.ok(setup.includes('<svg viewBox="0 0 24 24"'), 'icons are inline SVG, not emoji');
  const send = main.slice(main.indexOf('private sendReaction('), main.indexOf('private showReaction('));
  assert.ok(send.includes('reactionAllowed(this.lastReactionAt, now, REACTION_COOLDOWN_MS)'));
  assert.ok(send.includes("this.socket.emit('reaction:send', { icon })"));
  for (const banned of ['raise-hand', 'lower-hand', 'handRaised', 'approve-speak']) assert.ok(!send.includes(banned), `must not touch ${banned}`);
  const show = main.slice(main.indexOf('private showReaction('), main.indexOf('private async toggleMic('));
  assert.ok(show.includes('window.setTimeout(() => { if (!reactionVisible(shownAt, Date.now(), REACTION_SHOW_MS)) bubble.remove(); }, REACTION_SHOW_MS)'));
  const i18n = read('../src/i18n.ts');
  for (const name of REACTION_ICONS) assert.equal(i18n.split(`'react.${name}'`).length - 1, 2, `react.${name} in both languages`);
});
