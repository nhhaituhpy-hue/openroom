import type { Challenge } from 'altcha/types';
import type { Socket } from 'socket.io-client';

export type Captcha =
  | { id: string; provider: 'altcha'; challenge: Challenge }
  | { id: string; provider: 'turnstile'; siteKey: string; action: 'openroom_join'; cData: string };

// Only accept data, never a widget configuration, challenge URL or auxiliary media.
function valid(request: Captcha): boolean {
  if (!request || typeof request.id !== 'string' || !request.id) return false;
  if (request.provider === 'altcha') {
    const data = request.challenge;
    return !!data && typeof data === 'object' && !!data.parameters && typeof data.parameters === 'object'
      && Object.keys(data).every(key => key === 'parameters' || key === 'signature');
  }
  return request.provider === 'turnstile' && request.action === 'openroom_join'
    && typeof request.siteKey === 'string' && /^[\w-]{1,100}$/.test(request.siteKey)
    && typeof request.cData === 'string' && /^[\w-]{1,255}$/.test(request.cData);
}

export const captchaLimit = 90_000;

// Cancellation must also settle a hung widget import or an outstanding proof ack.
export async function retryChallenge(socket: Socket, ticket: Record<string, unknown>, request: Captcha,
  controller: AbortController, solve: (request: Captcha, signal: AbortSignal) => Promise<string>) {
  const { signal } = controller;
  if (!valid(request)) return { error: 'captcha-unavailable' };
  if (!socket.connected) return { error: 'unreachable' };
  const deadline = Date.now() + captchaLimit;
  const disconnect = () => controller.abort('unreachable');
  socket.once('disconnect', disconnect);
  const timer = setTimeout(() => controller.abort('captcha-expired'), captchaLimit);
  const stopped = new Promise<void>(resolve => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
  let sent = false;
  try {
    signal.throwIfAborted();
    const captchaToken = await Promise.race([solve(request, signal), stopped]);
    signal.throwIfAborted();
    if (!socket.connected) return { error: 'unreachable' };
    if (Date.now() >= deadline) return { error: 'captcha-expired' };
    if (typeof captchaToken !== 'string' || !captchaToken) return { error: 'captcha-failed' };
    sent = true;
    const ack = await Promise.race([socket.timeout(12500).emitWithAck('join', {
      ...ticket, captchaId: request.id, captchaToken,
    }), stopped]);
    signal.throwIfAborted();
    if (!socket.connected) return { error: 'unreachable' };
    if (Date.now() >= deadline) return { error: 'captcha-expired' };
    return ack?.error === 'captcha-required' ? { error: 'captcha-failed' } : ack;
  } catch (error) {
    if (error === 'cancelled' || error === 'captcha-expired' || error === 'captcha-failed') return { error };
    return { error: sent || error === 'unreachable' ? 'unreachable' : 'captcha-unavailable' };
  } finally {
    clearTimeout(timer);
    socket.off('disconnect', disconnect);
    controller.abort();
  }
}
