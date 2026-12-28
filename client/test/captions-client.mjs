import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('RP-47 captions are off by default and only start after the notice is accepted', () => {
  const html = read('index.html');
  const main = read('src/main.ts');
  assert.ok(html.includes('id="captions-btn"') && html.includes('id="captions-panel"'), 'a button and a notice panel exist');
  assert.ok(html.includes('id="captions-notice"') && html.includes('id="captions-on"'), 'the notice and the consent button exist');
  assert.ok(main.includes('private captionOn = false;'), 'captions start off');
  assert.ok(main.includes("toast(t('captions.needMic')"), 'no microphone, no captions');
  assert.ok(main.includes("this.socket.emit('caption:start', {}, (ack: any) =>"), 'audio starts only after the server accepted the consent');
  assert.ok(main.includes('this.beginCaptionRecording(track);'), 'the recorder starts after that answer');
  assert.ok(main.includes("this.socket.emit('caption:stop', {})"), 'turning off tells the server to stop');
  assert.ok(main.includes("recorder.stop()"), 'the local recorder stops too');
  assert.ok(main.includes('this.stopCaptions();\n    this.releaseMedia();') || main.includes('this.stopCaptions();'), 'leaving the room stops captions');
  // the recorder is created from the live microphone track only inside the consent path
  const begin = main.indexOf('private beginCaptionRecording');
  assert.ok(begin > 0 && main.indexOf('new MediaRecorder') > begin);
  assert.ok(!main.slice(0, begin).includes('new MediaRecorder'), 'no recorder before consent');
});
