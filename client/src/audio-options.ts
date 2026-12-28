// Audio processing the browser may or may not offer. Only constraints the
// browser reports in getSupportedConstraints() are ever requested, and a
// change never turns the microphone on by itself.
export type AudioOptionKey = 'echoCancellation' | 'noiseSuppression' | 'autoGainControl';
export type AudioOptions = Record<AudioOptionKey, boolean>;

export const AUDIO_OPTION_KEY = 'openroom:audio-options';
export const AUDIO_OPTION_KEYS: AudioOptionKey[] = ['echoCancellation', 'noiseSuppression', 'autoGainControl'];
export const DEFAULT_AUDIO_OPTIONS: AudioOptions = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export function supportedAudioOptions(supported: MediaTrackSupportedConstraints | undefined): AudioOptionKey[] {
  return AUDIO_OPTION_KEYS.filter((key) => supported?.[key] === true);
}

export function readAudioOptions(raw: string | null): AudioOptions {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    const out = { ...DEFAULT_AUDIO_OPTIONS };
    for (const key of AUDIO_OPTION_KEYS) if (typeof parsed?.[key] === 'boolean') out[key] = parsed[key];
    return out;
  } catch { return { ...DEFAULT_AUDIO_OPTIONS }; }
}

export function audioConstraints(options: AudioOptions, supported: MediaTrackSupportedConstraints | undefined,
  deviceId?: string): MediaTrackConstraints {
  const out: MediaTrackConstraints = {};
  for (const key of supportedAudioOptions(supported)) out[key] = options[key];
  if (deviceId) out.deviceId = { exact: deviceId };
  return out;
}
