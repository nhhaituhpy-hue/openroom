import type { types } from 'mediasoup-client';
import type { Socket } from 'socket.io-client';

// One state machine per direction. A media fault is not a signaling disconnect:
// restarting ICE keeps the authenticated socket and existing, user-opened tracks.
export function recoverIce(
  transport: types.Transport,
  socket: Socket,
  current: () => boolean,
  exhausted: () => void,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let operation: 'idle' | 'pending' | 'stalled' = 'idle';
  let attempts = 0;
  let stopped = false;
  const connected = () => transport.connectionState === 'connected';
  const active = () => !stopped && !transport.closed && socket.connected && current();
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  const stop = () => { stopped = true; cancel(); };
  transport.observer.once('close', stop);

  function after(ms: number) {
    cancel();
    timer = setTimeout(() => { timer = undefined; void restart(); }, ms);
  }

  async function restart() {
    if (!active() || operation === 'pending' || connected()) return;
    cancel();
    if (operation === 'stalled' || attempts >= 2) {
      stop();
      exhausted();
      return;
    }
    operation = 'pending';
    attempts++;
    // A queued WebRTC operation may never settle. Close the stalled transport
    // rather than stacking more renegotiations behind it.
    const watchdog = setTimeout(() => {
      // A healthy transport can outlive this deadline. Remember the stall
      // so the next failure retires it even if restartIce never settles.
      operation = 'stalled';
      void restart();
    }, 15000);
    transport.observer.once('close', clearWatchdog);
    function clearWatchdog() { clearTimeout(watchdog); }
    try {
      const result = await socket.timeout(5000).emitWithAck('restartIce', { transportId: transport.id });
      if (!active()) return;
      if (result?.ok && result.iceParameters) {
        // A completed negotiation does not imply packets are flowing yet.
        await transport.restartIce({ iceParameters: result.iceParameters });
      }
    } catch {
      // Timeouts and worker failures use the same bounded retry; never log ICE credentials.
    } finally {
      clearWatchdog();
      transport.observer.off('close', clearWatchdog);
      operation = 'idle';
      if (active()) {
        if (connected()) attempts = 0;
        else after(8000);
      }
    }
  }

  transport.on('connectionstatechange', state => {
    if (!active()) return;
    if (state === 'connected') {
      cancel();
      if (operation === 'idle') attempts = 0;
    } else if (state === 'failed' && (operation === 'stalled' || timer === undefined)) {
      void restart();
    } else if (state === 'disconnected' && operation !== 'pending' && timer === undefined) {
      after(4000);
    }
  });
}
