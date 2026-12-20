import { decoder, encoder, type Context, type Replay } from './sframe';

type Frame = { data: ArrayBuffer; type?: string };
type Transformer = {
  options: Context & { send: boolean };
  readable: ReadableStream<Frame>;
  writable: WritableStream<Frame>;
};
const replay: Replay = new Map();
const worker = self as unknown as { onrtctransform: (event: { transformer: Transformer }) => void; postMessage(msg: string): void };
worker.onrtctransform = ({ transformer: { options, readable, writable } }) => {
  const transform = options.send ? encoder(options) : decoder(options, replay);
  let warned = false;
  void readable.pipeThrough(new TransformStream<Frame, Frame>({
    async transform(frame, out) {
      try {
        const output = await transform(new Uint8Array(frame.data), frame.type ?? '');
        if (!output) return;
        frame.data = output.buffer;
        out.enqueue(frame);
      } catch {
        // Never pass through a failed frame, even if a codec or key is unavailable.
        if (!warned) worker.postMessage(options.send ? 'failed' : 'dropped');
        warned = true;
      }
    },
  })).pipeTo(writable).catch(() => { /* transceiver closed */ });
};
