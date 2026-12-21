import assert from 'node:assert/strict';
import test from 'node:test';
import * as stage from '../src/stage-motion.ts';

test('a camera power cycle is one cue per edge, not one per track or render', () => {
  const power = new stage.CameraPower();
  assert.equal(power.update(false, false), undefined);
  assert.equal(power.update(true, true), 'on');
  assert.equal(power.update(true, true), undefined);
  assert.equal(power.update(false, false), 'off');
  assert.equal(power.update(false, false), undefined);
  assert.equal(power.update(true, true), 'on');
});

test('remote publication and delivery may arrive separately, in either order', () => {
  for (const first of [[true, false], [false, true]]) {
    const power = new stage.CameraPower();
    power.update(false, false);
    assert.equal(power.update(...first), undefined);
    assert.equal(power.update(...first), undefined);
    assert.equal(power.update(true, true), 'on');
    assert.equal(power.update(...first), undefined);
    assert.equal(power.update(false, false), 'off');
  }
});

test('initial gallery subscriptions and voice-driven consumer swaps are not camera starts', () => {
  const power = new stage.CameraPower();
  assert.equal(power.update(true, false), undefined);
  assert.equal(power.update(true, true), undefined);
  assert.equal(power.update(true, false), undefined);
  assert.equal(power.update(true, true), undefined);
  assert.equal(power.update(false, false), 'off');
});

test('an unforwarded start or retired consumer cannot arm a later voice selection', () => {
  const power = new stage.CameraPower();
  power.update(false, false, 0);
  power.update(true, false, 10);
  assert.equal(power.update(true, true, 8000), undefined);
  power.update(true, false, 8100);
  assert.equal(power.update(false, false, 20000), undefined);
  power.update(true, false, 20001);
  assert.equal(power.update(false, false, 20002), undefined);
  assert.equal(power.update(true, true, 20003), 'on');
});

const live = () => Object.assign(new EventTarget(), { readyState: 'live' });

function fixture() {
  const preference = Object.assign(new EventTarget(), { matches: true });
  const motion = new stage.StageMotion(preference);
  const layers = new Set();
  const tile = {
    ownerDocument: {
      createElement(tag) {
        assert.equal(tag, 'span');
        return Object.assign(new EventTarget(), {
          dataset: {}, append(child) { this.child = child; }, setAttribute(key, value) { this[key] = value; },
          remove() { layers.delete(this); },
        });
      },
    },
    append(layer) { layers.add(layer); },
  };
  return { motion, preference, tile, layers };
}

test('rapid camera reversals supersede only their own overlay and removal resets the tile', () => {
  const { motion, tile, layers } = fixture();
  motion.camera(tile, 'self', false, null);
  motion.camera(tile, 'self', false, live()); // local track leads roster
  const [on] = layers;
  assert.equal(on.dataset.cue, 'on');
  assert.equal(on['aria-hidden'], 'true');
  motion.camera(tile, 'self', true, live());
  assert.deepEqual([...layers], [on]);
  motion.camera(tile, 'self', true, null);
  on.dispatchEvent(new Event('animationend'));
  assert.deepEqual([...layers].map(l => l.dataset.cue), ['off']);
  motion.drop(tile);
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', false, null);
  const [off] = layers;
  assert.equal(off.dataset.cue, 'off');
  off.dispatchEvent(new Event('animationend'));
  assert.equal(layers.size, 0);
});

test('screens stay quiet; losing a consumer during power-on cancels without faking power-off', () => {
  const { motion, tile, layers } = fixture();
  motion.camera(tile, 'screen', false, null);
  motion.camera(tile, 'screen', true, live());
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', false, null);
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 1);
  motion.camera(tile, 'peer', true, null);
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 0);
});

test('motion preference changes cancel in flight, with no deferred replay', () => {
  const { motion, tile, layers, preference } = fixture();
  motion.camera(tile, 'peer', false, null);
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 1);
  preference.matches = false;
  preference.dispatchEvent(new Event('change'));
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', false, null);
  assert.equal(layers.size, 0);
  preference.matches = true;
  preference.dispatchEvent(new Event('change'));
  motion.camera(tile, 'peer', false, null);
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', true, live());
  const [layer] = layers;
  layer.dispatchEvent(new Event('animationcancel'));
  assert.equal(layers.size, 0);
});

test('no motion without browser support, and no stuck layers without animation events', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tile, layers, motion } = fixture();
  for (const controller of [new stage.StageMotion(), motion]) {
    controller.camera(tile, 'self', false, null);
    controller.camera(tile, 'self', true, live());
    assert.equal(layers.size, Number(controller === motion));
    t.mock.timers.tick(2000);
    assert.equal(layers.size, 0);
  }
});

test('only a break boundary cues the visible surface; retries do not repeat a loss wave', () => {
  const { motion, tile: grid, layers } = fixture();
  const rest = { ...grid };
  const cues = () => [...layers].map(l => l.dataset.cue);
  motion.breakChange(grid, rest, false, false);
  assert.deepEqual(cues(), []);
  motion.breakChange(grid, rest, false, true);
  const [pause] = layers;
  assert.deepEqual(cues(), ['pause']);
  motion.breakChange(grid, rest, true, true);
  assert.deepEqual([...layers], [pause]);
  motion.breakChange(grid, rest, true, false);
  assert.deepEqual(cues(), ['resume']);
  motion.loss(grid, 0);
  const [wave] = layers;
  assert.deepEqual(cues(), ['loss']);
  motion.loss(grid, 1);
  assert.deepEqual([...layers], [wave]);
  motion.drop(grid);
  motion.loss(grid, 2);
  assert.deepEqual(cues(), []);
});

test('a hidden tile cannot replay a camera cue after a layout switch', () => {
  const { motion, tile, layers } = fixture();
  motion.camera(tile, 'peer', false, null);
  motion.camera(tile, 'peer', true, null);
  tile.hidden = true;
  motion.camera(tile, 'peer', true, null);
  tile.hidden = false;
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 0);
});

test('a partly delivered start under reduced motion stays suppressed', () => {
  const { motion, tile, layers, preference } = fixture();
  motion.camera(tile, 'peer', false, null);
  preference.matches = false;
  motion.camera(tile, 'peer', true, null);
  preference.matches = true;
  motion.camera(tile, 'peer', true, live());
  assert.equal(layers.size, 0);
  motion.camera(tile, 'peer', false, null);
  assert.equal(layers.size, 1);
  motion.drop(tile);
});

test('CRT shutters and beam are finite, opt-in and independent of media transforms', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/stage-motion.css', import.meta.url), 'utf8');
  assert.match(css, /prefers-reduced-motion:\s*no-preference/);
  assert.match(css, /pointer-events:\s*none/);
  assert.match(css, /\.tile\.speaking::after/);
  assert.match(css, /scaleX\(/);
  assert.match(css, /translateY\(/);
  assert.match(css, /reverse/);
  assert.doesNotMatch(css, /infinite|\bvideo\s*\{|\.controls/);
});

test('the next real edge works after re-enabling motion without a layout refresh', () => {
  const { motion, tile, preference, layers } = fixture();
  preference.matches = false;
  motion.camera(tile, 'self', false, null);
  preference.matches = true;
  motion.camera(tile, 'self', false, live());
  assert.deepEqual([...layers].map(l => l.dataset.cue), ['on']);
  motion.drop(tile);
});

test('track end cancels the reveal even before a consumer-close render', () => {
  const { motion, tile, layers } = fixture();
  const track = live();
  motion.camera(tile, 'peer', false, null);
  motion.camera(tile, 'peer', true, track);
  assert.equal(layers.size, 1);
  track.dispatchEvent(new Event('ended'));
  assert.equal(layers.size, 0);
});
