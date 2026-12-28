import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-15 the camera picker only appears for a live camera and never turns one on', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<select id="cam-select" class="ctrl cam-select hidden"/);
  assert.ok(main.includes("camSelect.addEventListener('change', () => { if (camSelect.value) void this.switchCam(camSelect.value); })"));
  assert.ok(main.includes("navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.fillCamSelect())"));
  const fill = main.slice(main.indexOf('private async fillCamSelect('), main.indexOf('// Swap the live webcam'));
  assert.ok(fill.includes("filter((device) => device.kind === 'videoinput')"));
  assert.ok(fill.includes('if (!this.webcamProducer || this.camOff'), 'hidden unless a camera is live');
  assert.ok(fill.includes('if (devices.length < 2)'), 'hidden with a single camera');
  assert.ok(!fill.includes('getUserMedia'), 'listing cameras opens none');
});

test('RP-15 switching a camera keeps a screen share and an off camera untouched', () => {
  const main = read('../src/main.ts');
  const sw = main.slice(main.indexOf('private async switchCam('), main.indexOf('// Replace the live microphone'));
  assert.ok(sw.includes('if (!this.webcamProducer || this.camOff) return;'), 'an off camera stays off');
  const publish = sw.indexOf('await this.publishDevice(');
  const close = sw.indexOf('previous.close()');
  assert.ok(publish > 0 && close > publish, 'new camera published before the old one is closed');
  assert.ok(sw.includes("this.socket.emit('closeProducer', { producerId: previous.id })"));
  assert.ok(!/share|screen/i.test(sw), 'the screen share producer is not referenced');
  const i18n = read('../src/i18n.ts');
  for (const key of ['cam.device', 'cam.switch']) assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
});
