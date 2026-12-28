import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-14 the microphone picker is only shown for real choices and switches through switchMic', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<select id="mic-select" class="ctrl mic-select hidden"/);
  assert.ok(main.includes("micSelect.addEventListener('change', () => { if (micSelect.value) void this.switchMic(micSelect.value); })"));
  assert.ok(main.includes("navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.fillMicSelect())"));
  const fill = main.slice(main.indexOf('private async fillMicSelect('), main.indexOf('// Replace the live microphone'));
  assert.ok(fill.includes("filter((device) => device.kind === 'audioinput')"), 'only audio inputs');
  assert.ok(fill.includes('if (devices.length < 2)'), 'hidden with a single microphone');
  assert.ok(fill.includes("device.label || t('mic.device'"), 'numbered fallback for blank labels');
  assert.ok(!fill.includes('getUserMedia'), 'listing devices never opens a microphone');
});

test('RP-14 switching publishes the new microphone before the old one is closed', () => {
  const main = read('../src/main.ts');
  const sw = main.slice(main.indexOf('private async switchMic('), main.indexOf('private async toggleCam('));
  const publish = sw.indexOf('await this.publishDevice(');
  const close = sw.indexOf('previous.close()');
  assert.ok(publish > 0 && close > publish, 'new source first, old producer closed after');
  assert.ok(sw.includes("this.socket.emit('closeProducer', { producerId: previous.id })"));
  assert.ok(sw.includes('await this.micProducer.pause()'), 'a muted microphone stays muted');
  const ended = main.slice(main.indexOf("track.addEventListener('ended', () => {\n          if (this.micProducer !== producer) return;"));
  assert.ok(ended.slice(0, 500).includes("this.socket.emit('closeProducer', { producerId: producer.id })"), 'ended mic stops publishing');
  const i18n = read('../src/i18n.ts');
  for (const key of ['mic.ended', 'mic.switch', 'mic.device']) assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
});
