// RP-50: a self-hosted language model for summarising already-transcribed
// text. Same destination rules as RP-49: the address must be local, checked on
// every request, and a local failure is reported — the text is never sent to
// an outside model instead. Only text goes here: no audio, no file names, no
// recording or room identifiers, and no new library permissions are involved.
import type { AISettings } from './aiSettings.js';
import { checkDestination, type Resolver } from './localAsr.js';

export interface LocalLlmDeps {
  request?: typeof fetch;
  resolve?: Resolver;
  timeoutMs?: number;
}

/** One chat completion against the local model. Throws 'local-llm' on any
 *  failure; callers must not fall back to a remote provider. */
export async function localSummarize(settings: AISettings, instructions: string, input: string,
  signal: AbortSignal, deps: LocalLlmDeps = {}): Promise<string> {
  if (!settings.localLlmUrl) throw new Error('local-llm');
  const destination = await checkDestination(settings.localLlmUrl, deps.resolve);
  if (!destination.ok) throw new Error('local-llm');
  const base = destination.url.href.endsWith('/') ? destination.url.href : `${destination.url.href}/`;
  const url = new URL('v1/chat/completions', base);
  const request = deps.request ?? fetch;
  const deadline = AbortSignal.timeout(deps.timeoutMs ?? 180_000);
  let res: Response;
  try {
    res = await request(url.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: settings.localLlmModel || 'local',
        stream: false,
        max_tokens: 4000,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: input },
        ],
      }),
      redirect: 'error',
      signal: AbortSignal.any([deadline, signal]),
    });
  } catch {
    throw new Error('local-llm');
  }
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new Error('local-llm'); }
  let data: any;
  try { data = await res.json(); } catch { throw new Error('local-llm'); }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('local-llm');
  const answer = content.trim();
  if (!answer || answer.length > 16000) throw new Error('local-llm');
  return answer;
}
