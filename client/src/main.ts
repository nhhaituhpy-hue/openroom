import { Device } from 'mediasoup-client';
import { io, type Socket } from 'socket.io-client';
import { api } from './api';
import { t, initI18n } from './i18n';
import { icon } from './icons';
import './style.css';

// ---- helpers -------------------------------------------------------------

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// `VITE_SIGNALING_URL` overrides the server origin; empty = same origin.
const SIGNALING_URL: string | undefined = import.meta.env.VITE_SIGNALING_URL;

interface PeerPublic {
  id: string;
  displayName: string;
  role: 'host' | 'guest';
  canSpeak: boolean;
  handRaised: boolean;
  hasAudio: boolean;
  hasVideo: boolean;
  hasScreen: boolean;
}

interface RemoteVideo {
  consumerId: string;
  peerId: string;
  appData: { mediaType?: string };
  track: MediaStreamTrack;
  paused: boolean;
}

// ---- app -----------------------------------------------------------------

class App {
  private socket!: Socket;
  private device = new Device();
  private selfId = '';
  private displayName = '';
  private roomId = '';

  private selfRole: 'host' | 'guest' = 'guest';
  private selfCanSpeak = false;
  private selfHandRaised = false;

  private hostEmail = '';
  private hostToken = '';
  private hostRoomId = '';
  private inviteCode = '';
  private roomName = '';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sendTransport: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private recvTransport: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private micProducer: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private webcamProducer: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private screenProducer: any = null;

  private remoteVideos = new Map<string, RemoteVideo>();
  private remoteAudioTracks = new Map<string, MediaStreamTrack>();
  private readonly remoteAudioStream = new MediaStream();

  private peers = new Map<string, PeerPublic>();
  private speakerOrder: string[] = [];
  private dominantId: string | null = null;
  private localStream: MediaStream | null = null;

  private micMuted = false;
  private camOff = false;
  private sharing = false;

  private recording = false;
  private recorder: MediaRecorder | null = null;
  private recChunks: Blob[] = [];
  private recCanvas: HTMLCanvasElement | null = null;
  private recInterval: number | null = null;
  private recAudioCtx: AudioContext | null = null;
  private recVideos = new Map<string, HTMLVideoElement>();
  private recStatus: 'idle' | 'recording' | 'saving' | 'saved' | 'failed' = 'idle';
  private recStatusTimer: number | null = null;

  constructor() {
    initI18n();
    // Re-render dynamic labels (people list, controls) when the language changes.
    document.addEventListener('openroom:lang', () => this.render());
    this.bindUI();
    const params = new URLSearchParams(location.search);
    const invite = params.get('invite');
    if (invite) $<HTMLInputElement>('#guest-code').value = invite;
    const name = localStorage.getItem('openroom:name');
    if (name) $<HTMLInputElement>('#guest-name').value = name;
    const email = localStorage.getItem('openroom:email');
    if (email) $<HTMLInputElement>('#host-email').value = email;
    if (params.get('tab') === 'host') this.showTab('host');
    const hostToken = localStorage.getItem('openroom:host-token');
    const hostEmail = localStorage.getItem('openroom:host-email');
    if (hostToken && hostEmail) {
      this.hostToken = hostToken;
      this.hostEmail = hostEmail;
      if (invite) void this.autoJoinHost(invite);
    }
  }

  // ---- UI wiring ---------------------------------------------------------

  private bindUI(): void {
    $<HTMLButtonElement>('#tab-guest').addEventListener('click', () => this.showTab('guest'));
    $<HTMLButtonElement>('#tab-host').addEventListener('click', () => this.showTab('host'));

    $<HTMLButtonElement>('#guest-join').addEventListener('click', () => void this.guestJoin());
    $<HTMLInputElement>('#guest-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.guestJoin();
    });
    $<HTMLInputElement>('#guest-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.guestJoin();
    });

    $<HTMLButtonElement>('#host-send-otp').addEventListener('click', () => void this.hostSendOtp());
    $<HTMLButtonElement>('#host-verify').addEventListener('click', () => void this.hostVerifyOtp());
    $<HTMLButtonElement>('#host-resend').addEventListener('click', () => void this.hostSendOtp());
    $<HTMLButtonElement>('#host-create-room').addEventListener('click', () => void this.hostCreateRoom());
    $<HTMLButtonElement>('#host-copy').addEventListener('click', () => this.copyInvite('#host-invite-url'));
    $<HTMLButtonElement>('#host-join-room').addEventListener('click', () => void this.hostJoinRoom());
    $<HTMLButtonElement>('#invite-send').addEventListener('click', () => void this.sendInvites());
    $<HTMLInputElement>('#host-otp').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.hostVerifyOtp();
    });

    $<HTMLButtonElement>('#raise-hand-btn').addEventListener('click', () => this.raiseHand());
    $<HTMLButtonElement>('#mic-btn').addEventListener('click', () => void this.toggleMic());
    $<HTMLButtonElement>('#cam-btn').addEventListener('click', () => void this.toggleCam());
    $<HTMLButtonElement>('#share-btn').addEventListener('click', () => void this.toggleShare());
    $<HTMLButtonElement>('#record-btn').addEventListener('click', () => void this.toggleRecording());
    $<HTMLButtonElement>('#leave-btn').addEventListener('click', () => this.leave());
    $<HTMLButtonElement>('#invite-copy').addEventListener('click', () => this.copyInvite('#invite-code-display'));

    $<HTMLButtonElement>('#toggle-chat').addEventListener('click', () => this.togglePanel('chat-panel'));
    $<HTMLButtonElement>('#toggle-people').addEventListener('click', () => this.togglePanel('people-panel'));
    document.querySelectorAll('[data-close-panel]').forEach((b) => b.addEventListener('click', () => this.togglePanel(null)));

    const chatInput = $<HTMLInputElement>('#chat-input');
    $<HTMLButtonElement>('#chat-send').addEventListener('click', () => this.sendChat());
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.sendChat();
    });

    $<HTMLAudioElement>('#remote-audio').srcObject = this.remoteAudioStream;
  }

  // One side panel at a time; the stage reserves room for it so nothing is covered.
  private togglePanel(id: string | null): void {
    for (const name of ['chat-panel', 'people-panel']) {
      const el = $<HTMLElement>(`#${name}`);
      if (name === id) el.classList.toggle('hidden');
      else el.classList.add('hidden');
    }
    const chatOpen = !$<HTMLElement>('#chat-panel').classList.contains('hidden');
    const peopleOpen = !$<HTMLElement>('#people-panel').classList.contains('hidden');
    $<HTMLElement>('#meeting-body').classList.toggle('has-panel', chatOpen || peopleOpen);
    $<HTMLButtonElement>('#toggle-chat').setAttribute('aria-pressed', String(chatOpen));
    $<HTMLButtonElement>('#toggle-people').setAttribute('aria-pressed', String(peopleOpen));
    if (chatOpen) $<HTMLInputElement>('#chat-input').focus();
  }

  private showTab(mode: 'guest' | 'host'): void {
    $<HTMLButtonElement>('#tab-guest').classList.toggle('active', mode === 'guest');
    $<HTMLButtonElement>('#tab-host').classList.toggle('active', mode === 'host');
    $<HTMLElement>('#guest-form').classList.toggle('hidden', mode !== 'guest');
    $<HTMLElement>('#host-form').classList.toggle('hidden', mode !== 'host');
    this.showJoinError('');
  }

  private copyInvite(sel: string): void {
    const el = $(sel);
    const text = el.textContent || '';
    const value = text.startsWith('http') ? text : `${location.origin}/?invite=${text}`;
    void navigator.clipboard?.writeText(value);
  }

  // ---- host login --------------------------------------------------------

  private async hostSendOtp(): Promise<void> {
    const email = $<HTMLInputElement>('#host-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return this.showJoinError(t('invalid.email'));
    localStorage.setItem('openroom:email', email);
    this.hostEmail = email;
    this.showJoinError(t('sending.code'), false);
    try {
      const r = await api<{ ok?: boolean; error?: string }>('/api/auth/request-otp', {
        method: 'POST',
        body: { email },
      });
      if (r.error) return this.showJoinError(this.humanizeApiError(r.error));
      $<HTMLElement>('#host-step-email').classList.add('hidden');
      $<HTMLElement>('#host-step-otp').classList.remove('hidden');
      this.showJoinError('');
      $<HTMLInputElement>('#host-otp').focus();
    } catch {
      this.showJoinError(t('err.unreachable'));
    }
  }

  private async hostVerifyOtp(): Promise<void> {
    const code = $<HTMLInputElement>('#host-otp').value.trim();
    if (!code) return this.showJoinError(t('enter.otp'));
    this.showJoinError(t('verifying'), false);
    try {
      const r = await api<{ ok?: boolean; token?: string; error?: string }>('/api/auth/verify-otp', {
        method: 'POST',
        body: { email: this.hostEmail, code },
      });
      if (r.error || !r.token) return this.showJoinError(this.humanizeApiError(r.error ?? 'unknown'));
      this.hostToken = r.token;
      localStorage.setItem('openroom:host-token', r.token);
      localStorage.setItem('openroom:host-email', this.hostEmail);
      location.href = '/home';
    } catch {
      this.showJoinError(t('err.unreachable'));
    }
  }

  private async hostCreateRoom(): Promise<void> {
    this.showJoinError(t('creating.room'), false);
    try {
      const r = await api<{ roomId?: string; inviteCode?: string; error?: string }>('/api/rooms', {
        method: 'POST',
        token: this.hostToken,
        body: { name: t('room.name.default') },
      });
      if (r.error || !r.roomId || !r.inviteCode) return this.showJoinError(this.humanizeApiError(r.error ?? 'unknown'));
      this.hostRoomId = r.roomId;
      this.inviteCode = r.inviteCode;
      $<HTMLSpanElement>('#host-invite-code').textContent = r.inviteCode;
      $<HTMLElement>('#host-invite-url').textContent = `${location.origin}/?invite=${r.inviteCode}`;
      $<HTMLElement>('#host-room-info').classList.remove('hidden');
      $<HTMLElement>('#invite-email-box').classList.remove('hidden');
      this.showJoinError('');
    } catch {
      this.showJoinError(t('err.unreachable'));
    }
  }

  private async sendInvites(): Promise<void> {
    const input = $<HTMLInputElement>('#invite-emails');
    const status = $<HTMLElement>('#invite-status');
    const emails = input.value.split(',').map((e) => e.trim()).filter(Boolean);
    if (emails.length === 0) {
      status.textContent = t('invite.send.missing');
      return;
    }
    if (!this.hostRoomId) return;
    status.textContent = t('invite.send.sending');
    try {
      const r = await api<{ ok?: boolean; sent?: number; error?: string }>(
        `/api/rooms/${this.hostRoomId}/invite`,
        {
          method: 'POST',
          token: this.hostToken,
          body: { emails, inviteUrl: `${location.origin}/?invite=${this.inviteCode}` },
        },
      );
      if (r.error) {
        status.textContent = t('invite.send.failed');
        return;
      }
      status.textContent = t('invite.send.sent', { n: String(r.sent ?? emails.length) });
      input.value = '';
    } catch {
      status.textContent = t('invite.send.failed');
    }
  }

  // ---- join --------------------------------------------------------------

  private async guestJoin(): Promise<void> {
    const code = $<HTMLInputElement>('#guest-code').value.trim().toUpperCase();
    const name = $<HTMLInputElement>('#guest-name').value.trim();
    if (!code) return this.showJoinError(t('enter.invite'));
    if (!name) return this.showJoinError(t('enter.name'));
    localStorage.setItem('openroom:name', name);
    this.displayName = name;
    this.inviteCode = code;

    let roomName = '';
    try {
      const inv = await api<{ valid?: boolean; name?: string }>(`/api/invites/${code}`);
      if (inv.valid) roomName = inv.name ?? '';
    } catch {
      /* socket join below will validate anyway */
    }
    this.roomName = roomName;
    await this.connectAndJoin({ inviteCode: code, displayName: name, role: 'guest' });
  }

  private async autoJoinHost(inviteCode: string): Promise<void> {
    this.inviteCode = inviteCode;
    let roomId = '';
    let roomName = '';
    try {
      const inv = await api<{ valid?: boolean; roomId?: string; name?: string }>(`/api/invites/${inviteCode}`);
      if (inv.valid && inv.roomId) {
        roomId = inv.roomId;
        roomName = inv.name ?? '';
      }
    } catch {
      /* fall through to host tab */
    }
    if (!roomId) {
      this.showTab('host');
      return;
    }
    this.hostRoomId = roomId;
    this.roomName = roomName;
    this.displayName = this.hostEmail.split('@')[0];
    await this.hostJoinRoom();
  }

  private async hostJoinRoom(): Promise<void> {
    await this.connectAndJoin({
      roomId: this.hostRoomId,
      displayName: this.displayName || this.hostEmail.split('@')[0],
      role: 'host',
      token: this.hostToken,
    });
  }

  private async connectAndJoin(payload: Record<string, unknown>): Promise<void> {
    this.showJoinError(t('connecting'), false);
    try {
      this.socket = io(SIGNALING_URL, { transports: ['websocket', 'polling'], reconnectionAttempts: 5 });

      const ack = await new Promise<any>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(t('conn.timeout'))), 15000);
        this.socket.once('connect_error', (err) => {
          clearTimeout(timer);
          reject(new Error(t('conn.unreachable', { msg: err.message })));
        });
        this.socket.emit('join', payload, (resp: any) => {
          clearTimeout(timer);
          resolve(resp);
        });
      });

      if (ack?.error) throw new Error(this.humanizeError(ack.error));
      if (!ack?.ok) throw new Error(t('err.unexpected'));

      this.selfId = ack.selfId;
      this.selfRole = ack.role ?? 'guest';
      this.selfCanSpeak = ack.canSpeak ?? false;
      this.peers = new Map((ack.peers ?? []).map((p: PeerPublic) => [p.id, p]));

      await this.device.load({ routerRtpCapabilities: ack.routerRtpCapabilities });
      this.bindSignaling();
      this.showMeeting();

      $<HTMLSpanElement>('#room-label').textContent = this.roomName;
      if (this.selfRole === 'host' && this.inviteCode) {
        $<HTMLElement>('#invite-bar').classList.remove('hidden');
        $<HTMLElement>('#invite-code-display').textContent = this.inviteCode;
      }

      await this.setupRecvTransport();
      if (this.selfCanSpeak) {
        await this.ensureSendTransport();
        await this.startLocalMedia();
      } else {
        this.render();
      }
      $<HTMLAudioElement>('#remote-audio').play().catch(() => {});
    } catch (err) {
      this.showJoinError((err as Error).message);
      try {
        this.socket?.close();
      } catch {
        /* noop */
      }
    }
  }

  private humanizeError(code: string): string {
    const msg = t(`err.${code}`);
    return msg === `err.${code}` ? t('err.fallback', { code }) : msg;
  }

  private humanizeApiError(code: string): string {
    const msg = t(`api.${code}`);
    return msg === `api.${code}` ? t('api.fallback', { code }) : msg;
  }

  private showJoinError(msg: string, isError = true): void {
    const el = $<HTMLDivElement>('#join-error');
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
    el.classList.toggle('error', isError);
  }

  private showMeeting(): void {
    this.showJoinError('');
    $<HTMLDivElement>('#join-screen').classList.add('hidden');
    $<HTMLDivElement>('#meeting-screen').classList.remove('hidden');
  }

  private showJoinScreen(): void {
    $<HTMLDivElement>('#meeting-screen').classList.add('hidden');
    $<HTMLDivElement>('#join-screen').classList.remove('hidden');
  }

  // ---- signaling ---------------------------------------------------------

  private bindSignaling(): void {
    this.socket.on('peerJoined', (p: PeerPublic) => {
      this.peers.set(p.id, p);
      this.render();
    });
    this.socket.on('peerLeft', (peerId: string) => {
      this.peers.delete(peerId);
      this.render();
    });
    this.socket.on('peersUpdated', (peers: PeerPublic[]) => {
      this.peers = new Map(peers.map((p) => [p.id, p]));
      this.render();
    });
    this.socket.on('speakers', (data: { peerIds: string[] }) => {
      this.speakerOrder = data.peerIds;
      this.render();
    });
    this.socket.on('dominantSpeaker', (data: { peerId: string | null }) => {
      this.dominantId = data.peerId;
      this.render();
    });
    this.socket.on('chat', (msg: { peerId: string; displayName: string; text: string; ts: number }) => {
      this.addChatMessage(msg);
    });

    this.socket.on('newConsumer', (data: any) => void this.onNewConsumer(data));
    this.socket.on('consumerClosed', (data: { consumerId: string }) => this.onConsumerClosed(data.consumerId));
    this.socket.on('consumerPaused', (data: { consumerId: string }) => this.onConsumerPaused(data.consumerId, true));
    this.socket.on('consumerResumed', (data: { consumerId: string }) => this.onConsumerPaused(data.consumerId, false));
    this.socket.on('producerClosed', (data: { peerId: string; producerId: string }) => this.render());

    // Raise-hand / speak permission.
    this.socket.on('hand-raised', (data: { peerId: string; displayName: string }) => {
      if (this.selfRole === 'host') {
        this.addChatMessage({
          peerId: 'system',
          displayName: t('system'),
          text: `${data.displayName} ${t('system.raise')}`,
          ts: Date.now(),
        });
      }
      this.render();
    });
    this.socket.on('speak-approved', () => void this.onSpeakApproved());
    this.socket.on('speak-revoked', () => void this.onSpeakRevoked());

    this.socket.on('disconnect', () => {
      this.showJoinError(t('conn.lost'), true);
    });
  }

  private async onSpeakApproved(): Promise<void> {
    this.selfCanSpeak = true;
    this.selfHandRaised = false;
    try {
      await this.ensureSendTransport();
      await this.startLocalMedia();
    } catch (err) {
      console.error('start media failed', err);
    }
    this.render();
  }

  private onSpeakRevoked(): void {
    this.selfCanSpeak = false;
    this.stopLocalMedia();
    this.render();
  }

  private async onNewConsumer(data: any): Promise<void> {
    try {
      const consumer = await this.recvTransport.consume({
        id: data.consumerId,
        producerId: data.producerId,
        kind: data.kind,
        rtpParameters: data.rtpParameters,
      });
      if (data.kind === 'audio') {
        this.remoteAudioTracks.set(data.consumerId, consumer.track);
        this.remoteAudioStream.addTrack(consumer.track);
      } else {
        this.remoteVideos.set(data.consumerId, {
          consumerId: data.consumerId,
          peerId: data.peerId,
          appData: data.appData ?? {},
          track: consumer.track,
          paused: !!data.producerPaused,
        });
        try {
          consumer.requestKeyFrame();
        } catch {
          /* noop */
        }
        this.socket.emit('requestConsumerKeyframe', { consumerId: data.consumerId });
        this.render();
      }
    } catch (err) {
      console.error('consume failed', err);
    }
  }

  private onConsumerClosed(consumerId: string): void {
    const audio = this.remoteAudioTracks.get(consumerId);
    if (audio) {
      this.remoteAudioStream.removeTrack(audio);
      this.remoteAudioTracks.delete(consumerId);
    }
    if (this.remoteVideos.delete(consumerId)) this.render();
  }

  private onConsumerPaused(consumerId: string, paused: boolean): void {
    const v = this.remoteVideos.get(consumerId);
    if (v) {
      v.paused = paused;
      this.render();
    }
  }

  // ---- transports --------------------------------------------------------

  private async setupRecvTransport(): Promise<void> {
    this.recvTransport = await this.createTransport('recv');
  }

  private async ensureSendTransport(): Promise<void> {
    if (this.sendTransport) return;
    this.sendTransport = await this.createTransport('send');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private createTransport(direction: 'send' | 'recv'): Promise<any> {
    return new Promise((resolve, reject) => {
      const payload: any = { direction };
      if (direction === 'recv') payload.rtpCapabilities = this.device.rtpCapabilities;
      this.socket.emit('createTransport', payload, (resp: any) => {
        if (resp?.error) return reject(new Error(resp.error));
        const options = {
          id: resp.id,
          iceParameters: resp.iceParameters,
          iceCandidates: resp.iceCandidates,
          dtlsParameters: resp.dtlsParameters,
          sctpParameters: resp.sctpParameters,
        };
        const transport =
          direction === 'send'
            ? this.device.createSendTransport(options)
            : this.device.createRecvTransport(options);

        transport.on('connect', ({ dtlsParameters }: any, cb: any, errback: any) => {
          this.socket.emit(
            'connectTransport',
            { transportId: resp.id, dtlsParameters },
            (r: any) => (r?.error ? errback(new Error(r.error)) : cb()),
          );
        });

        if (direction === 'send') {
          transport.on('produce', ({ kind, rtpParameters, appData }: any, cb: any, errback: any) => {
            this.socket.emit(
              'produce',
              { transportId: resp.id, kind, rtpParameters, appData },
              (r: any) => (r?.error ? errback(new Error(r.error)) : cb({ id: r.id })),
            );
          });
        }

        resolve(transport);
      });
    });
  }

  // ---- local media -------------------------------------------------------

  private async startLocalMedia(): Promise<void> {
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch {
      try {
        this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        this.localStream = null;
      }
    }

    if (!this.localStream) {
      this.render();
      return;
    }

    const audioTrack = this.localStream.getAudioTracks()[0];
    const videoTrack = this.localStream.getVideoTracks()[0];

    if (audioTrack && this.sendTransport) {
      this.micProducer = await this.sendTransport.produce({
        track: audioTrack,
        codecOptions: { opusStereo: true, opusDtx: true },
        appData: { mediaType: 'mic' },
      });
    }

    if (videoTrack && this.sendTransport) {
      this.webcamProducer = await this.sendTransport.produce({
        track: videoTrack,
        encodings: [
          { maxBitrate: 100_000, scalabilityMode: 'S1T3' },
          { maxBitrate: 300_000, scalabilityMode: 'S1T3' },
          { maxBitrate: 900_000, scalabilityMode: 'S1T3' },
        ],
        codecOptions: { videoGoogleStartBitrate: 1000 },
        appData: { mediaType: 'webcam' },
      });
    }

    this.render();
  }

  private stopLocalMedia(): void {
    for (const p of [this.micProducer, this.webcamProducer, this.screenProducer]) {
      if (p) {
        try {
          p.close();
        } catch {
          /* noop */
        }
      }
    }
    this.micProducer = this.webcamProducer = this.screenProducer = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.micMuted = false;
    this.camOff = false;
    this.sharing = false;
  }

  // ---- controls ----------------------------------------------------------

  private raiseHand(): void {
    if (this.selfHandRaised) return;
    this.socket.emit('raise-hand');
    this.selfHandRaised = true;
    this.render();
  }

  private approveSpeak(peerId: string): void {
    this.socket.emit('approve-speak', { peerId });
  }

  private revokeSpeak(peerId: string): void {
    this.socket.emit('revoke-speak', { peerId });
  }

  private async toggleMic(): Promise<void> {
    if (!this.micProducer) return;
    this.micMuted = !this.micMuted;
    if (this.micMuted) {
      await this.micProducer.pause();
      this.socket.emit('pauseProducer', { producerId: this.micProducer.id });
    } else {
      await this.micProducer.resume();
      this.socket.emit('resumeProducer', { producerId: this.micProducer.id });
    }
    this.render();
  }

  private async toggleCam(): Promise<void> {
    if (this.camOff) {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      this.webcamProducer = await this.sendTransport.produce({
        track,
        encodings: [
          { maxBitrate: 100_000, scalabilityMode: 'S1T3' },
          { maxBitrate: 300_000, scalabilityMode: 'S1T3' },
          { maxBitrate: 900_000, scalabilityMode: 'S1T3' },
        ],
        codecOptions: { videoGoogleStartBitrate: 1000 },
        appData: { mediaType: 'webcam' },
      });
      if (this.localStream) {
        this.localStream.getVideoTracks().forEach((t) => t.stop());
        const audio = this.localStream.getAudioTracks();
        this.localStream = new MediaStream([...audio, track]);
      }
      this.camOff = false;
    } else if (this.webcamProducer) {
      const producer = this.webcamProducer;
      this.webcamProducer = null;
      producer.close();
      this.socket.emit('closeProducer', { producerId: producer.id });
      this.localStream?.getVideoTracks().forEach((t) => t.stop());
      this.camOff = true;
    }
    this.render();
  }

  private async toggleShare(): Promise<void> {
    if (this.sharing && this.screenProducer) {
      const producer = this.screenProducer;
      this.screenProducer = null;
      this.sharing = false;
      producer.close();
      this.socket.emit('closeProducer', { producerId: producer.id });
      this.render();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      this.screenProducer = await this.sendTransport.produce({
        track,
        encodings: [{ maxBitrate: 3_000_000 }],
        codecOptions: { videoGoogleStartBitrate: 1000 },
        appData: { mediaType: 'screen' },
      });
      this.sharing = true;
      track.onended = () => void this.toggleShare();
      this.render();
    } catch {
      /* user cancelled */
    }
  }

  private setRecStatus(s: 'idle' | 'recording' | 'saving' | 'saved' | 'failed'): void {
    this.recStatus = s;
    this.render();
    if (this.recStatusTimer) window.clearTimeout(this.recStatusTimer);
    if (s === 'saved' || s === 'failed') {
      this.recStatusTimer = window.setTimeout(() => {
        this.recStatus = 'idle';
        this.render();
      }, 3000);
    }
  }

  private videoElFor(track: MediaStreamTrack): HTMLVideoElement {
    let v = this.recVideos.get(track.id);
    if (!v) {
      v = document.createElement('video');
      v.srcObject = new MediaStream([track]);
      v.muted = true;
      v.playsInline = true;
      void v.play().catch(() => {});
      this.recVideos.set(track.id, v);
    }
    return v;
  }

  private async toggleRecording(): Promise<void> {
    if (this.recStatus === 'recording') await this.stopRecording();
    else await this.startRecording();
  }

  private async startRecording(): Promise<void> {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas 2d');
      this.recCanvas = canvas;

      // Mixed audio: local mic + all remote audio tracks.
      const audioTracks: MediaStreamTrack[] = [];
      this.localStream?.getAudioTracks().forEach((t) => audioTracks.push(t));
      this.remoteAudioStream.getAudioTracks().forEach((t) => audioTracks.push(t));
      let combinedAudio: MediaStreamTrack | null = null;
      if (audioTracks.length > 0) {
        const ac = new AudioContext();
        this.recAudioCtx = ac;
        const dest = ac.createMediaStreamDestination();
        for (const t of audioTracks) {
          try {
            ac.createMediaStreamSource(new MediaStream([t])).connect(dest);
          } catch {
            /* skip */
          }
        }
        combinedAudio = dest.stream.getAudioTracks()[0] ?? null;
      }

      // Composite: draw every video tile into a grid.
      const draw = (): void => {
        if (!ctx || !this.recCanvas) return;
        ctx.fillStyle = '#0f1117';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const tracks: MediaStreamTrack[] = [];
        const lt = this.localStream?.getVideoTracks()[0];
        if (lt) tracks.push(lt);
        for (const v of this.remoteVideos.values()) tracks.push(v.track);
        const cols = Math.ceil(Math.sqrt(Math.max(tracks.length, 1)));
        const cellW = canvas.width / cols;
        const cellH = canvas.height / cols;
        tracks.forEach((track, i) => {
          const el = this.videoElFor(track);
          if (el && el.videoWidth > 0) {
            const x = (i % cols) * cellW;
            const y = Math.floor(i / cols) * cellH;
            ctx.drawImage(el, x, y, cellW, cellH);
          }
        });
      };

      this.recInterval = window.setInterval(draw, 1000 / 15);
      draw();

      const stream = canvas.captureStream(15);
      if (combinedAudio) stream.addTrack(combinedAudio);
      const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
      );
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      this.recChunks = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) this.recChunks.push(e.data);
      };
      rec.onstop = () => void this.onRecordingStopped();
      rec.start(1000);
      this.recorder = rec;
      this.setRecStatus('recording');
    } catch (err) {
      console.error('record start failed', err);
      this.setRecStatus('failed');
    }
  }

  private async stopRecording(): Promise<void> {
    if (this.recInterval) {
      window.clearInterval(this.recInterval);
      this.recInterval = null;
    }
    this.setRecStatus('saving');
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    } else {
      await this.onRecordingStopped();
    }
    this.recCanvas = null;
    this.recVideos.forEach((v) => {
      v.srcObject = null;
    });
    this.recVideos.clear();
    if (this.recAudioCtx) {
      void this.recAudioCtx.close().catch(() => {});
      this.recAudioCtx = null;
    }
  }

  private async onRecordingStopped(): Promise<void> {
    if (this.recChunks.length === 0) {
      this.setRecStatus('failed');
      return;
    }
    const blob = new Blob(this.recChunks, { type: 'video/webm' });
    this.recChunks = [];
    const roomName = this.roomName || 'Recording';
    const fileName = `recording-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`;
    try {
      const resp = await fetch(
        `/api/recordings?room=${encodeURIComponent(roomName)}&filename=${encodeURIComponent(fileName)}`,
        { method: 'POST', headers: { authorization: `Bearer ${this.hostToken}` }, body: blob },
      );
      const data = await resp.json().catch(() => ({}));
      this.setRecStatus(!resp.ok || data.error ? 'failed' : 'saved');
    } catch {
      this.setRecStatus('failed');
    }
  }

  private leave(): void {
    if (this.recStatus === 'recording') {
      if (this.recInterval) window.clearInterval(this.recInterval);
      this.recInterval = null;
      this.recorder?.stop();
    }
    this.socket?.emit('leave');
    this.socket?.close();
    this.stopLocalMedia();
    this.remoteVideos.clear();
    this.remoteAudioTracks.clear();
    this.peers = new Map();
    this.selfCanSpeak = false;
    this.selfHandRaised = false;
    this.showJoinScreen();
  }

  private sendChat(): void {
    const input = $<HTMLInputElement>('#chat-input');
    const text = input.value.trim();
    if (!text) return;
    this.socket.emit('chat', { text });
    input.value = '';
  }

  private addChatMessage(msg: { peerId: string; displayName: string; text: string; ts: number }): void {
    const log = $<HTMLDivElement>('#chat-log');
    const line = document.createElement('div');
    line.className = 'chat-line' + (msg.peerId === this.selfId ? ' me' : '') + (msg.peerId === 'system' ? ' system' : '');
    line.innerHTML = `<span class="chat-name">${esc(msg.displayName)}</span><span class="chat-text">${esc(msg.text)}</span>`;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  // ---- rendering ---------------------------------------------------------

  private render(): void {
    this.renderGrid();
    this.renderPeople();
    $<HTMLSpanElement>('#peer-count').textContent = String(this.peers.size);
    $<HTMLSpanElement>('#people-count').textContent = String(this.peers.size);

    const isListener = this.selfRole === 'guest' && !this.selfCanSpeak;
    const raiseBtn = $<HTMLButtonElement>('#raise-hand-btn');
    raiseBtn.classList.toggle('hidden', !isListener);
    $<HTMLElement>('#listen-banner').classList.toggle('hidden', !isListener);
    for (const id of ['#mic-btn', '#cam-btn', '#share-btn']) {
      $<HTMLButtonElement>(id).classList.toggle('hidden', isListener);
    }
    if (isListener && this.selfHandRaised) {
      raiseBtn.innerHTML = `${icon('hand', 16)}<span>${t('raise.waiting')}</span>`;
      raiseBtn.disabled = true;
    } else {
      raiseBtn.innerHTML = `${icon('hand', 16)}<span>${t('raise.hand')}</span>`;
      raiseBtn.disabled = false;
    }

    // Show what is actually being sent: no producer means the device is off.
    const micOff = this.micMuted || !this.micProducer;
    const camOff = this.camOff || !this.webcamProducer;
    $<HTMLButtonElement>('#mic-btn').innerHTML = icon(micOff ? 'mic-off' : 'mic');
    $<HTMLButtonElement>('#cam-btn').innerHTML = icon(camOff ? 'video-off' : 'video');
    $<HTMLButtonElement>('#mic-btn').classList.toggle('off', micOff);
    $<HTMLButtonElement>('#cam-btn').classList.toggle('off', camOff);
    $<HTMLButtonElement>('#share-btn').classList.toggle('on', this.sharing);

    const recBtn = $<HTMLButtonElement>('#record-btn');
    recBtn.classList.toggle('hidden', this.selfRole !== 'host');
    recBtn.classList.toggle('on', this.recStatus === 'recording');
    // Every state has an icon, so the button still reads when the label is hidden on phones.
    const recIcons = { idle: 'circle', recording: 'square', saving: 'refresh-cw', saved: 'check', failed: 'alert-triangle' };
    const recKey = this.recStatus === 'recording' ? 'stop' : this.recStatus === 'idle' ? 'start' : this.recStatus;
    recBtn.innerHTML = `${icon(recIcons[this.recStatus], 16)}<span class="btn-label">${t(`record.${recKey}`)}</span>`;
    recBtn.title = t(`record.${recKey}`);
  }

  private renderGrid(): void {
    const grid = $<HTMLDivElement>('#video-grid');
    const frag = document.createDocumentFragment();

    if (this.localStream) {
      frag.appendChild(this.buildVideoTile('local', t('you'), this.localStream, false, this.selfId === this.dominantId));
    }

    for (const v of this.remoteVideos.values()) {
      if (v.appData.mediaType !== 'screen') continue;
      frag.appendChild(this.buildVideoTile(v.consumerId, this.peerName(v.peerId), new MediaStream([v.track]), v.paused, false, true));
    }

    const webcams = [...this.remoteVideos.values()].filter((v) => v.appData.mediaType !== 'screen');
    const rank = new Map(this.speakerOrder.map((id, i) => [id, i]));
    webcams.sort((a, b) => (rank.get(a.peerId) ?? 999) - (rank.get(b.peerId) ?? 999));
    for (const v of webcams) {
      const dominant = v.peerId === this.dominantId;
      frag.appendChild(this.buildVideoTile(v.consumerId, this.peerName(v.peerId), new MediaStream([v.track]), v.paused, dominant));
    }

    // Nobody has a camera or screen on: show who is here instead of a blank stage.
    if (!frag.childElementCount) {
      const empty = document.createElement('div');
      empty.className = 'stage-empty';
      const hint =
        this.selfRole === 'host' && this.inviteCode
          ? t('stage.empty.host', { code: this.inviteCode })
          : t('stage.empty.guest');
      empty.innerHTML =
        `<div class="tile-avatar">${this.avatar(this.displayName || t('you'))}</div>` +
        `<p class="stage-empty-title">${esc(this.roomName || t('stage.empty.title'))}</p>` +
        `<p class="muted">${esc(hint)}</p>`;
      frag.appendChild(empty);
    }

    grid.replaceChildren(frag);
  }

  private buildVideoTile(
    id: string,
    label: string,
    stream: MediaStream,
    paused: boolean,
    dominant: boolean,
    isScreen = false,
  ): HTMLDivElement {
    const tile = document.createElement('div');
    tile.className = 'tile' + (dominant ? ' dominant' : '') + (isScreen ? ' screen' : '') + (paused ? ' paused' : '');
    tile.dataset.id = id;

    if (paused) {
      tile.innerHTML = `<div class="tile-avatar">${this.avatar(label)}</div>`;
    } else {
      const video = document.createElement('video');
      video.autoplay = true;
      video.playsInline = true;
      video.muted = id === 'local';
      video.srcObject = stream;
      tile.appendChild(video);
    }

    const name = document.createElement('div');
    name.className = 'tile-name';
    name.textContent = label;
    tile.appendChild(name);
    return tile;
  }

  private avatar(name: string): string {
    return esc(name.trim().slice(0, 1).toUpperCase() || '?');
  }

  private peerName(peerId: string): string {
    return this.peers.get(peerId)?.displayName ?? peerId;
  }

  private renderPeople(): void {
    const list = $<HTMLDivElement>('#people-list');
    list.replaceChildren();
    list.appendChild(this.personRow(this.displayName || t('you'), true, null));
    for (const p of this.peers.values()) {
      if (p.id === this.selfId) continue;
      list.appendChild(this.personRow(p.displayName, false, p));
    }
  }

  private personRow(name: string, isSelf: boolean, p: PeerPublic | null): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'person';

    let badges = '';
    let actions = '';
    if (p) {
      badges = `<span class="role-badge ${p.role === 'host' ? 'host' : ''}">${p.role === 'host' ? t('role.host') : t('role.guest')}</span>`;
      if (p.handRaised) badges += `<span class="hand-badge">${icon('hand', 12)} ${t('hand.waiting')}</span>`;
      if (p.hasAudio) badges += `<span class="muted ico">${icon('mic', 14)}</span>`;
      if (p.hasVideo) badges += `<span class="muted ico">${icon('video', 14)}</span>`;
      if (p.hasScreen) badges += `<span class="muted ico">${icon('monitor', 14)}</span>`;

      if (this.selfRole === 'host' && p.role === 'guest') {
        if (!p.canSpeak) {
          actions = `<div class="person-actions"><button class="approve" data-approve="${p.id}">${t('approve')}</button></div>`;
        } else {
          actions = `<div class="person-actions"><button class="revoke" data-revoke="${p.id}">${t('revoke')}</button></div>`;
        }
      }
    } else {
      badges = `<span class="role-badge host">${this.selfRole === 'host' ? t('role.host.self') : t('role.guest.self')}</span>`;
    }

    row.innerHTML =
      `<span class="person-avatar">${this.avatar(name)}</span>` +
      `<span class="person-main"><span class="person-name" title="${esc(name)}">${esc(name)}</span>` +
      `<span class="person-meta">${badges}</span></span>${actions}`;

    row.querySelector('[data-approve]')?.addEventListener('click', (e) => {
      this.approveSpeak((e.currentTarget as HTMLElement).dataset.approve!);
    });
    row.querySelector('[data-revoke]')?.addEventListener('click', (e) => {
      this.revokeSpeak((e.currentTarget as HTMLElement).dataset.revoke!);
    });

    return row;
  }
}

new App();