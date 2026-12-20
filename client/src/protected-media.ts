import { roomKey, type Context } from './sframe';
import { t } from './i18n';

type RoomKey = Awaited<ReturnType<typeof roomKey>>;
type Source = Context['source'];
type Transform = new (worker: Worker, options: Context & { send: boolean }) => unknown;

async function unlock(check: string): Promise<RoomKey | undefined> {
  const dialog = document.querySelector<HTMLDialogElement>('#key-dialog')!;
  const form = document.querySelector<HTMLFormElement>('#unlock')!;
  const input = document.querySelector<HTMLInputElement>('#media-key')!;
  const error = document.querySelector('#key-error')!;
  error.textContent = '';
  let pending = false;
  let result: RoomKey | undefined;
  document.querySelector<HTMLButtonElement>('#key-cancel')!.onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    if (pending) return;
    pending = true;
    try {
      const key = await roomKey(input.value.trim());
      if (!dialog.open) return;
      if (key.check !== check) throw Error();
      result = key;
      dialog.close();
    } catch {
      error.textContent = t('secure.wrong');
      input.select();
    } finally { pending = false; }
  };
  dialog.showModal();
  await new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), { once: true }));
  input.value = '';
  form.onsubmit = null;
  return result;
}

export class ProtectedMedia {
  private worker = new Worker(new URL('./media-worker.ts', import.meta.url), { type: 'module' });
  private key: RoomKey;
  private constructor(key: RoomKey, fail: () => void) {
    this.key = key;
    this.worker.onerror = fail;
    this.worker.onmessage = event => { if (event.data === 'failed') fail(); };
  }
  static async create(check: string, handler: string, fail: () => void) {
    // Only enable handlers verified to install the transform before negotiation.
    if (!crypto.subtle || handler !== 'Chrome111' || !('RTCRtpScriptTransform' in window)
        || !('transform' in RTCRtpSender.prototype) || !('transform' in RTCRtpReceiver.prototype)) throw Error();
    const key = await unlock(check);
    return key && new ProtectedMedia(key, fail);
  }
  get check() { return this.key.check; }
  get code() { return this.key.code; }
  close() {
    this.worker.onerror = this.worker.onmessage = null;
    this.worker.terminate();
    this.key.base.fill(0);
  }
  bind(send: boolean, source: Source, peer: string) {
    const { RTCRtpScriptTransform } = window as unknown as { RTCRtpScriptTransform: Transform };
    const options = { send, source, peer, base: this.key.base };
    return (rtp: RTCRtpSender | RTCRtpReceiver) => {
      const endpoint = rtp as unknown as { transform: unknown };
      endpoint.transform = new RTCRtpScriptTransform(this.worker, options);
      if (!endpoint.transform) throw Error('Transform unavailable');
    };
  }
}
