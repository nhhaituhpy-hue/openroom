import { Device } from 'mediasoup-client';
import { io, type Socket } from 'socket.io-client';
import './style.css';

// ---- helpers -------------------------------------------------------------

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

// `VITE_SIGNALING_URL` overrides the server origin; empty = same origin
// (nginx proxies /socket.io in production).
const SIGNALING_URL: string | undefined = import.meta.env.VITE_SIGNALING_URL;

interface PeerPublic {
  id: string;
  displayName: string;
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

  constructor() {
    this.bindUI();
    const room = new URLSearchParams(location.search).get('room');
    if (room) $<HTMLInputElement>('#join-room').value = room;
    const name = localStorage.getItem('openroom:name');
    if (name) $<HTMLInputElement>('#join-name').value = name;
  }

  // ---- UI wiring ---------------------------------------------------------

  private bindUI(): void {
    $<HTMLButtonElement>('#join-btn').addEventListener('click', () => void this.join());
    $<HTMLInputElement>('#join-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.join();
    });
    $<HTMLInputElement>('#join-room').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.join();
    });

    $<HTMLButtonElement>('#mic-btn').addEventListener('click', () => void this.toggleMic());
    $<HTMLButtonElement>('#cam-btn').addEventListener('click', () => void this.toggleCam());
    $<HTMLButtonElement>('#share-btn').addEventListener('click', () => void this.toggleShare());
    $<HTMLButtonElement>('#leave-btn').addEventListener('click', () => this.leave());

    $<HTMLButtonElement>('#toggle-chat').addEventListener('click', () => this.togglePanel('chat-panel'));
    $<HTMLButtonElement>('#toggle-people').addEventListener('click', () => this.togglePanel('people-panel'));

    const chatInput = $<HTMLInputElement>('#chat-input');
    $<HTMLButtonElement>('#chat-send').addEventListener('click', () => this.sendChat());
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.sendChat();
    });

    const audio = $<HTMLAudioElement>('#remote-audio');
    audio.srcObject = this.remoteAudioStream;
  }

  private togglePanel(id: string): void {
    const panel = $<HTMLElement>(`#${id}`);
    panel.classList.toggle('hidden');
  }

  // ---- join --------------------------------------------------------------

  private async join(): Promise<void> {
    const name = $<HTMLInputElement>('#join-name').value.trim();
    const room = $<HTMLInputElement>('#join-room').value.trim();
    const password = $<HTMLInputElement>('#join-password').value;

    if (!name) return this.showJoinError('Please enter your name.');
    if (!room) return this.showJoinError('Please enter a room name.');

    localStorage.setItem('openroom:name', name);
    this.displayName = name;
    this.roomId = room;

    $<HTMLButtonElement>('#join-btn').disabled = true;
    this.showJoinError('Connecting…', false);

    try {
      this.socket = io(SIGNALING_URL, {
        transports: ['websocket', 'polling'],
        reconnectionAttempts: 5,
      });

      const ack = await new Promise<any>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Join timed out.')), 15000);
        this.socket.once('connect_error', (err) => {
          clearTimeout(t);
          reject(new Error(`Cannot reach the server: ${err.message}`));
        });
        this.socket.emit('join', { roomId: room, displayName: name, password }, (resp: any) => {
          clearTimeout(t);
          resolve(resp);
        });
      });

      if (ack?.error) throw new Error(this.humanizeError(ack.error));
      if (!ack?.ok) throw new Error('Join failed (unexpected response).');

      this.selfId = ack.selfId;
      this.peers = new Map((ack.peers ?? []).map((p: PeerPublic) => [p.id, p]));
      this.showJoinError('');

      await this.device.load({ routerRtpCapabilities: ack.routerRtpCapabilities });

      this.bindSignaling();

      // Enter the meeting UI first (so we have a user gesture for autoplay).
      this.showMeeting();
      $<HTMLSpanElement>('#room-label').textContent = `· ${room}`;

      await this.setupTransports();
      await this.startLocalMedia();
      void this.remoteAudioStream.getTracks().forEach(() => {});
      $<HTMLAudioElement>('#remote-audio').play().catch(() => {});
    } catch (err) {
      this.showJoinError((err as Error).message);
      $<HTMLButtonElement>('#join-btn').disabled = false;
      try {
        this.socket?.close();
      } catch {
        /* noop */
      }
    }
  }

  private humanizeError(code: string): string {
    switch (code) {
      case 'invalid-room-id':
        return 'Invalid room name (letters, numbers, dash, underscore).';
      case 'missing-display-name':
        return 'Please enter your name.';
      case 'invalid-password':
        return 'Wrong room password.';
      case 'room-full':
        return 'This room is full.';
      case 'internal-error':
        return 'Server error.';
      default:
        return `Join failed: ${code}`;
    }
  }

  private showJoinError(msg: string, isError = true): void {
    const el = $<HTMLDivElement>('#join-error');
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
    el.classList.toggle('error', isError);
  }

  private showMeeting(): void {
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

    this.socket.on('disconnect', () => {
      this.showJoinError('Connection lost — please rejoin.', true);
    });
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
        // Ask the SFU for a keyframe so the first frame decodes promptly.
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

  private async setupTransports(): Promise<void> {
    this.sendTransport = await this.createTransport('send');
    this.recvTransport = await this.createTransport('recv');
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
    // Try camera + mic, degrade gracefully to mic-only, then listen-only.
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
        // Simulcast: 3 spatial layers so the SFU can send a low-res layer to
        // thumbnail tiles and full-res to the active speaker (see docs).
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

  // ---- controls ----------------------------------------------------------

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
      // Re-acquire the camera.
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

  private leave(): void {
    this.socket?.emit('leave');
    this.socket?.close();
    // Tear down local media.
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.remoteVideos.clear();
    this.remoteAudioTracks.clear();
    this.peers = new Map();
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
    line.className = 'chat-line' + (msg.peerId === this.selfId ? ' me' : '');
    line.innerHTML = `<span class="chat-name">${esc(msg.displayName)}</span><span class="chat-text">${esc(msg.text)}</span>`;
    log.appendChild(line);
    log.scrollTop = log.scrollHeight;
  }

  // ---- rendering ---------------------------------------------------------

  private render(): void {
    this.renderGrid();
    this.renderPeople();
    $<HTMLSpanElement>('#peer-count').textContent = String(this.peers.size);
    $<HTMLButtonElement>('#mic-btn').classList.toggle('off', this.micMuted);
    $<HTMLButtonElement>('#cam-btn').classList.toggle('off', this.camOff);
    $<HTMLButtonElement>('#share-btn').classList.toggle('off', this.sharing);
  }

  private renderGrid(): void {
    const grid = $<HTMLDivElement>('#video-grid');
    const existing = new Set<string>();
    const frag = document.createDocumentFragment();

    // Local tile (always first).
    if (this.localStream) {
      const tile = this.buildVideoTile(
        'local',
        'You',
        this.localStream,
        false,
        this.selfId === this.dominantId,
      );
      frag.appendChild(tile);
      existing.add('local');
    }

    // Screen shares (stage).
    for (const v of this.remoteVideos.values()) {
      if (v.appData.mediaType !== 'screen') continue;
      frag.appendChild(this.buildVideoTile(v.consumerId, this.peerName(v.peerId), new MediaStream([v.track]), v.paused, false, true));
      existing.add(v.consumerId);
    }

    // Remote webcams, ordered by speaker order (active speakers first).
    const webcams = [...this.remoteVideos.values()].filter((v) => v.appData.mediaType !== 'screen');
    const rank = new Map(this.speakerOrder.map((id, i) => [id, i]));
    webcams.sort((a, b) => (rank.get(a.peerId) ?? 999) - (rank.get(b.peerId) ?? 999));
    for (const v of webcams) {
      const dominant = v.peerId === this.dominantId;
      frag.appendChild(this.buildVideoTile(v.consumerId, this.peerName(v.peerId), new MediaStream([v.track]), v.paused, dominant));
      existing.add(v.consumerId);
    }

    // Keep DOM stable: reuse existing <video> elements when possible.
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
    tile.className =
      'tile' + (dominant ? ' dominant' : '') + (isScreen ? ' screen' : '') + (paused ? ' paused' : '');
    tile.dataset.id = id;

    if (paused) {
      tile.innerHTML = `<div class="tile-avatar">${this.avatar(label)}</div>`;
    } else {
      const video = document.createElement('video');
      video.autoplay = true;
      video.playsInline = true;
      video.muted = id === 'local'; // mute our own echo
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
    // Self first.
    list.appendChild(this.personRow(this.displayName + ' (you)', true));
    for (const p of this.peers.values()) {
      if (p.id === this.selfId) continue;
      list.appendChild(this.personRow(p.displayName, false, p));
    }
  }

  private personRow(name: string, isSelf: boolean, p?: PeerPublic): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'person';
    const icons =
      p && !isSelf
        ? `<span class="person-icons">${p.hasAudio ? '🎙️' : '🔇'} ${p.hasVideo ? '📷' : ''} ${p.hasScreen ? '🖥️' : ''}</span>`
        : '';
    row.innerHTML = `<span class="person-avatar">${this.avatar(name)}</span><span class="person-name">${esc(name)}${isSelf ? '' : ''}</span>${icons}`;
    return row;
  }
}

new App();