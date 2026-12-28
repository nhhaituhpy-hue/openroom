import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUDIO_OPTION_KEYS, audioConstraints, readAudioOptions, supportedAudioOptions } from '../src/audio-options.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('RP-17 only audio constraints the browser reports are requested', () => {
  assert.deepEqual(supportedAudioOptions({ echoCancellation: true, noiseSuppression: false, autoGainControl: true }), ['echoCancellation', 'autoGainControl']);
  assert.deepEqual(supportedAudioOptions({}), []);
  assert.deepEqual(supportedAudioOptions(undefined), []);
  const constraints = audioConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    { echoCancellation: true, noiseSuppression: true }, 'mic-1');
  assert.deepEqual(constraints, { echoCancellation: true, noiseSuppression: true, deviceId: { exact: 'mic-1' } });
  assert.deepEqual(audioConstraints({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }, { noiseSuppression: true }), { noiseSuppression: false });
  assert.ok(!('autoGainControl' in audioConstraints({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }, { echoCancellation: true })), 'unsupported keys are omitted');
});

test('RP-17 stored choices fall back to defaults and bad input is ignored', () => {
  assert.deepEqual(readAudioOptions(null), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  assert.deepEqual(readAudioOptions('not json'), { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
  assert.deepEqual(readAudioOptions('{"noiseSuppression":false,"autoGainControl":"yes"}'), { echoCancellation: true, noiseSuppression: false, autoGainControl: true });
  assert.equal(AUDIO_OPTION_KEYS.length, 3);
});

test('RP-17 the controls follow real support and never switch a microphone on', () => {
  const html = read('../index.html');
  const main = read('../src/main.ts');
  assert.match(html, /<details id="audio-options" class="audio-options hidden">/);
  for (const id of ['opt-echo', 'opt-noise', 'opt-gain']) assert.ok(html.includes(`id="${id}"`), id);
  const setup = main.slice(main.indexOf('private setupAudioOptions('), main.indexOf('// Re-open the live microphone'));
  assert.ok(setup.includes('supportedAudioOptions(navigator.mediaDevices.getSupportedConstraints())'));
  assert.ok(setup.includes("if (!supported.length) { panel.classList.add('hidden'); return; }"));
  assert.ok(setup.includes('label.classList.toggle(\'hidden\', !offered)'), 'unsupported rows are hidden');
  const apply = main.slice(main.indexOf('private async applyAudioOptions('), main.indexOf('// Output selection only exists'));
  assert.ok(apply.includes('if (!this.micProducer || this.micMuted) return;'), 'no microphone is opened when it is off or muted');
  assert.ok(!/getUserMedia/.test(apply), 'the handler itself opens no device');
  assert.ok(main.includes("audio: audioConstraints(this.audioOptions, navigator.mediaDevices.getSupportedConstraints()"), 'constraints are used when acquiring the mic');
  const i18n = read('../src/i18n.ts');
  for (const key of ['audio.title', 'audio.echo', 'audio.noise', 'audio.gain']) assert.equal(i18n.split(`'${key}'`).length - 1, 2, `${key} in both languages`);
});
