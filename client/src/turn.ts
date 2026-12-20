import type { types } from 'mediasoup-client';
import type { Socket } from 'socket.io-client';

// Update even an idle transport: its first producer/consumer can arrive hours
// after join. Do not tear down an active allocation or restart device capture.
export function renewTurn(transport: types.Transport, socket: Socket, delay?: number): void {
  if (!delay) return;
  let timer = setTimeout(refresh, delay);
  transport.observer.once('close', () => clearTimeout(timer));

  async function refresh() {
    if (transport.closed) return;
    let next = 10_000;
    try {
      const reply = await socket.timeout(10_000).emitWithAck('refreshIceServers', { transportId: transport.id });
      if (transport.closed || !reply?.ok || !reply.turnRefreshMs) return;
      await transport.updateIceServers({ iceServers: reply.iceServers });
      next = reply.turnRefreshMs;
    } catch {
      // Retry transient timeouts without logging credential-bearing responses.
    }
    if (!transport.closed) timer = setTimeout(refresh, next);
  }
}
