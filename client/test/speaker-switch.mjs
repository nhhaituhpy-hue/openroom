import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-16 the speaker picker only exists where setSinkId is available', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<select id="speaker-select" class="ctrl speaker-select hidden"/);
  assert.ok(main.includes("speakerSelect.addEventListener('change', () => { if (speakerSelect.value) void this.setSpeaker(speakerSelect.value); })"));
  const fill = main.slice(main.indexOf('private async fillSpeakerSelect('), main.indexOf('private async setSpeaker('));
  assert.ok(fill.includes("typeof audio.setSinkId !== 'function'"), 'hidden without setSinkId');
  assert.ok(fill.includes("filter((device) => device.kind === 'audiooutput')"), 'outputs only');
  assert.ok(fill.includes('if (devices.length < 2)'), 'hidden with one output');
  assert.ok(!fill.includes('getUserMedia'), 'listing outputs opens no device');
});

test('RP-16 switching the speaker only touches remote playback, never inputs or the recording', () => {
  const main = read('../src/main.ts');
  const sw = main.slice(main.indexOf('private async setSpeaker('), main.indexOf('// The camera picker'));
  assert.ok(sw.includes("$<HTMLAudioElement>('#remote-audio')"));
  assert.ok(sw.includes('await audio.setSinkId(deviceId)'));
  assert.ok(!/getUserMedia|recAudioCtx|localStream|remoteAudioStream|producer/i.test(sw), 'no input, recording or producer touched');
  assert.ok(sw.includes("toast(t('speaker.failed')"), 'a refused sink is reported, not silent');
  const i18n = read('../src/i18n.ts');
  for (const key of ['speaker.title', 'speaker.device', 'speaker.failed']) assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
});
