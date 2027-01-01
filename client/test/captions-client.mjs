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

test('RP-48 the translation is an extra line and a failure never removes the Vietnamese source', () => {
  const html = read('index.html');
  const main = read('src/main.ts');
  assert.ok(html.includes('id="captions-translate"'), 'a translation choice exists');
  assert.ok(html.includes('value="off"') && html.includes('value="en"'), 'off or English');
  assert.ok(main.includes("this.socket.emit('caption:translate', { lang: this.captionTranslate ? 'en' : 'off' })"), 'the choice is sent only after consent exists');
  assert.ok(main.includes("if (this.captionTranslate) this.socket?.emit('caption:translate', { lang: 'en' })"), 'and re-applied when captions start');
  // the source text is written first and the translation is appended as its own element
  const line = main.slice(main.indexOf("const item = document.createElement('p');\n        item.className = 'caption-line';"), main.indexOf("layer.append(item);"));
  assert.ok(line.indexOf('item.append(who, document.createTextNode(line.text))') < line.indexOf("translated.className = 'caption-translation'"), 'source first');
  assert.ok(line.includes("item.append(translated)") && line.includes("note.className = 'caption-failed'"));
  assert.ok(!/line\.text\s*=/.test(main), 'a translation never overwrites the source text');
  assert.ok(main.includes("this.socket.on('caption:translation'") && main.includes("this.socket.on('caption:translation-failed'"));
  assert.ok(main.includes("translation: data.text, failed: false"), 'the translation lives beside the source, not in place of it');
  // the server emits the source before asking for a translation
  const server = readFileSync(new URL('../../server/src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  assert.ok(server.indexOf("emit('caption:text'") < server.indexOf('session.translateFor(peer.id, result.text)'), 'source is already sent');
});
