import assert from 'node:assert/strict';
import test from 'node:test';
import { layerFor } from '../src/stage.ts';
import {
  cameraConstraints,
  cameraEncodings,
  planVideoConsumerUpdates,
  selectSpatialLayer,
  setTrackContentHint,
} from '../src/video-stream.ts';

test('cameraEncodings returns fresh scaled 3-layer simulcast for normal rooms and single layer for E2EE', () => {
  const first = cameraEncodings(false);
  assert.equal(first.length, 3);
  assert.deepEqual(first.map((e) => e.scaleResolutionDownBy), [4, 2, 1]);
  assert.deepEqual(first.map((e) => e.scalabilityMode), ['L1T3', 'L1T3', 'L1T3']);
  assert.ok(first[0].maxBitrate < first[1].maxBitrate && first[1].maxBitrate < first[2].maxBitrate);
  assert.ok((first[0].maxFramerate ?? 30) <= 15);

  // Mutating returned objects must not affect future publications.
  first[0].rid = 'mutated';
  first[0].maxBitrate = 1;
  const second = cameraEncodings(false);
  assert.equal(second[0].rid, 'r0');
  assert.notEqual(second[0].maxBitrate, 1);

  assert.deepEqual(cameraEncodings(true), [{ maxBitrate: 900_000 }]);
});

test('cameraConstraints caps capture framerate and setTrackContentHint applies hints safely', () => {
  const c = cameraConstraints();
  assert.deepEqual(c.width, { ideal: 1280 });
  assert.deepEqual(c.height, { ideal: 720 });
  assert.deepEqual(c.frameRate, { ideal: 24, max: 30 });

  const track = { contentHint: '' };
  setTrackContentHint(track, 'motion');
  assert.equal(track.contentHint, 'motion');
  setTrackContentHint(track, 'detail');
  assert.equal(track.contentHint, 'detail');
  // Must not throw on objects without contentHint or read-only property.
  setTrackContentHint({}, 'motion');
});

test('server-paused consumers resume once with exact tile layer; hidden tiles stay or become paused', () => {
  const consumers = [
    { consumerId: 'thumb', isScreen: false, producerPaused: false, clientPaused: true },
    { consumerId: 'main', isScreen: false, producerPaused: false, clientPaused: true },
    { consumerId: 'screen', isScreen: true, producerPaused: false, clientPaused: true },
    { consumerId: 'clipped-new', isScreen: false, producerPaused: false, clientPaused: true },
    { consumerId: 'clipped-old', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 0 },
  ];
  const widths = new Map([
    ['thumb', 220],
    ['main', 800],
    ['screen', 960],
  ]);

  const plan = planVideoConsumerUpdates(consumers, widths, {
    pageHidden: false,
    recording: false,
    selectLayer: layerFor,
  });
  assert.deepEqual(plan.resume, [
    { consumerId: 'thumb', spatialLayer: 0, temporalLayer: 2 },
    { consumerId: 'main', spatialLayer: 2, temporalLayer: 2 },
    { consumerId: 'screen' },
  ]);
  assert.deepEqual(plan.pause, ['clipped-old']);
  assert.deepEqual(plan.layers, []);
});

test('background tabs pause all active video unless recording is active, and resume on return', () => {
  const active = [
    { consumerId: 'cam1', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 1 },
    { consumerId: 'scr1', isScreen: true, producerPaused: false, clientPaused: false },
  ];
  const widths = new Map([['cam1', 420], ['scr1', 900]]);

  // Tab hidden, not recording -> pause everything.
  const bg = planVideoConsumerUpdates(active, widths, {
    pageHidden: true,
    recording: false,
    selectLayer: layerFor,
  });
  assert.deepEqual(bg.pause, ['cam1', 'scr1']);
  assert.deepEqual(bg.resume, []);

  // Tab hidden, recording active -> keep consumers active at recording cell width.
  const bgRec = planVideoConsumerUpdates(
    [
      { consumerId: 'cam1', isScreen: false, producerPaused: false, clientPaused: true },
      { consumerId: 'paused-cam', isScreen: false, producerPaused: true, clientPaused: true },
    ],
    widths,
    { pageHidden: true, recording: true, recordingCellWidth: 640, selectLayer: layerFor },
  );
  assert.deepEqual(bgRec.resume, [{ consumerId: 'cam1', spatialLayer: 2, temporalLayer: 2 }]);
  assert.deepEqual(bgRec.pause, []);

  // Tab returns -> paused visible tiles resume with current tile layer.
  const fg = planVideoConsumerUpdates(
    [
      { consumerId: 'cam1', isScreen: false, producerPaused: false, clientPaused: true, spatialLayer: 1 },
      { consumerId: 'scr1', isScreen: true, producerPaused: false, clientPaused: true },
    ],
    new Map([['cam1', 700], ['scr1', 900]]),
    { pageHidden: false, recording: false, selectLayer: layerFor },
  );
  assert.deepEqual(fg.resume, [
    { consumerId: 'cam1', spatialLayer: 2, temporalLayer: 2 },
    { consumerId: 'scr1' },
  ]);
});

test('active camera consumers emit setPreferredLayers only when the target spatial layer changes', () => {
  const consumers = [
    { consumerId: 'same', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 1 },
    { consumerId: 'promoted', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 0 },
    { consumerId: 'screen', isScreen: true, producerPaused: false, clientPaused: false },
  ];
  const widths = new Map([['same', 450], ['promoted', 720], ['screen', 900]]);
  const plan = planVideoConsumerUpdates(consumers, widths, {
    pageHidden: false,
    recording: false,
    selectLayer: layerFor,
  });
  assert.deepEqual(plan.pause, []);
  assert.deepEqual(plan.resume, []);
  assert.deepEqual(plan.layers, [{ consumerId: 'promoted', spatialLayer: 2, temporalLayer: 2 }]);
});

test('selectSpatialLayer upgrades immediately and applies downgrade deadband hysteresis', () => {
  assert.equal(selectSpatialLayer(299), 0);
  assert.equal(selectSpatialLayer(300), 1);
  assert.equal(selectSpatialLayer(639), 1);
  assert.equal(selectSpatialLayer(640), 2);

  // Upgrades happen immediately at standard breakpoints.
  assert.equal(selectSpatialLayer(300, 0), 1);
  assert.equal(selectSpatialLayer(640, 0), 2);
  assert.equal(selectSpatialLayer(640, 1), 2);

  // Small shrinks stay inside the deadband to avoid PLI oscillation.
  assert.equal(selectSpatialLayer(610, 2), 2);
  assert.equal(selectSpatialLayer(600, 2), 2);
  assert.equal(selectSpatialLayer(599, 2), 1);
  assert.equal(selectSpatialLayer(299, 2), 0);
  assert.equal(selectSpatialLayer(280, 1), 1);
  assert.equal(selectSpatialLayer(270, 1), 1);
  assert.equal(selectSpatialLayer(269, 1), 0);
});

test('planVideoConsumerUpdates defaults to hysteresis when selectLayer is omitted', () => {
  const consumers = [
    { consumerId: 'hold2', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 2 },
    { consumerId: 'drop2', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 2 },
    { consumerId: 'hold1', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 1 },
    { consumerId: 'drop1', isScreen: false, producerPaused: false, clientPaused: false, spatialLayer: 1 },
  ];
  const widths = new Map([
    ['hold2', 610],
    ['drop2', 590],
    ['hold1', 280],
    ['drop1', 260],
  ]);
  const plan = planVideoConsumerUpdates(consumers, widths, {
    pageHidden: false,
    recording: false,
  });
  assert.deepEqual(plan.pause, []);
  assert.deepEqual(plan.resume, []);
  assert.deepEqual(plan.layers, [
    { consumerId: 'drop2', spatialLayer: 1, temporalLayer: 2 },
    { consumerId: 'drop1', spatialLayer: 0, temporalLayer: 2 },
  ]);
});
