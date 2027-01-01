import { formatCountdown } from './countdown';
import { showBranding } from './branding';
import { partDay } from './record-day';
import { inviteCode } from './host-model';
import { copyCode } from './invite-copy';
import { renewTurn } from './turn';
import { recoverIce } from './ice-recovery';
import { Device, type types } from 'mediasoup-client';
import { ProtectedMedia } from './protected-media';
import { io, type Socket } from 'socket.io-client';
import { showInviteQR, closeInviteQR } from './invite-qr-dialog';
import { guestSession } from './guest-session';
import { retryChallenge } from './captcha';
import { solveCaptcha } from './captcha-view';
import { memberSignIn } from './member-signin';
import { api } from './api';
import { t, lang, initI18n } from './i18n';
import { icon } from './icons';
import { signal, micHalo, watchMotion } from './attention';
import { toast, updateToast, dismissToast, clearToasts } from './toast';
import { fold, galleryPage, gridCapacity, gridRects, spotlightPlan, toneOf, type Rect } from './stage';
import { cameraConstraints, cameraEncodings, planVideoConsumerUpdates, selectSpatialLayer, setTrackContentHint } from './video-stream';
import {
  ASR_LANGUAGES,
  formatOffsetLabel,
  formatTranscriptMarkdown,
  mergeCaptionEvent,
  sanitizeExportText,
  type CaptionEntry,
  type CaptionState,
} from './tinyasr-catalog';
import { LiveTinyAsr } from './live-asr';
import { BrowserCaptionTranslator, TRANSLATE_LANGUAGES } from './browser-translator';
import {
  clearLiveTranscript,
  summarizeLiveRoom,
  type GatewayKind,
  type GatewayLanguage,
} from './ai-gateway';
import './style.css';
import './session.css';
import './guest-controls.css';
import { ScreenShare } from './screen-share';
import './gallery.css';
import { StageMotion } from './stage-motion';
import './stage-motion.css';
import './record-guard.css';
import './attention.css';
import { RecordingGuardView } from './record-guard-view';
import { guardCopy } from './record-guard-strings';
import {Intermission,type Clock} from './intermission';
import { DeviceCheck } from './device-check';
import './device-check.css';
import { ConnectionQuality, type QualitySample } from './connection-quality';
import './connection-quality.css';
import { RecordingParts, PART_STATE_KEY } from './recording-parts';
import { IdbQueueStore, LocalQueue, partKey, queueEnabled, QUEUE_SETTING, type QueuedPart } from './recording-queue';
type QaItem = { id: string; peerId: string; displayName: string; text: string; ts: number; answered: boolean; votes: number };
type PollOption = { id: string; text: string; votes: number };
type PollView = { id: string; question: string; options: PollOption[]; open: boolean; ts: number };
import { REACTION_COOLDOWN_MS, REACTION_ICONS, REACTION_SHOW_MS, REACTION_SVG, reactionAllowed, reactionVisible, type ReactionIcon } from './reactions';
import { AUDIO_OPTION_KEY, AUDIO_OPTION_KEYS, audioConstraints, readAudioOptions, supportedAudioOptions, type AudioOptionKey, type AudioOptions } from './audio-options';

// ---- helpers -------------------------------------------------------------

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

interface PeerPublic {
  id: string;
  displayName: string;
  role: 'host' | 'guest';
  canSpeak: boolean;
  shareId: string | null;
  shareApproved: boolean;
  handRaised: boolean;
  handRaisedAt: number;
  joinedAt: number;
  hasAudio: boolean;
  hasVideo: boolean;
  hasScreen: boolean;
}

interface RemoteVideo {
  consumerId: string;
  producerId: string;
  peerId: string;
  appData: { mediaType?: string };
  track: MediaStreamTrack;
  paused: boolean;
  clientPaused: boolean;
}

/** One rectangle on the stage: a person (camera or avatar) or a shared screen. */
interface TileModel {
  key: string;
  kind: 'self' | 'peer' | 'screen';
  peerId: string;
  name: string;
  label: string;
  track: MediaStreamTrack | null;
  /** Remote video consumer, used for pause/resume and camera simulcast layer selection. */
  consumerId: string | null;
  micOff: boolean;
  speaking: boolean;
  /** RP-39: screen producer this tile shows (the key of its annotation layer). */
  producerId?: string | null;
}

type RosterKind = 'queue' | 'presenter' | 'listener';

const LISTENER_PAGE = 50;
const collator = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

// ---- app -----------------------------------------------------------------

class App {
  private socket!: Socket;
  private epoch = 0;
  private mediaRebuilt?: Partial<Record<'send' | 'recv', boolean>>;
  private allocationIds?: Partial<Record<'send' | 'recv', string>>;
  private earlyConsumers?: Map<string, any>;
  private joining = false;
  private cancelWait?: () => void;
  private inviteTimer?: number;
  private inviteRevision = 0;
  private entry?: { paused: boolean; revision: number };
  private protection?: { active: boolean; revision: number; allowed: boolean; required?: boolean; unavailable?: boolean };
  private protectionBusy = false;
  private entryBusy = false;
  private requests = new Map<string, string>();
  private protectedMedia?: ProtectedMedia;
  private retry?: number;
  private retryCount = 0;
  private ticket?: Record<string,unknown>;
  private consumers = new Map<string, {close():void}>();
  private pendingConsumers = new Set<string>();
  private rest = new Intermission(async (action,until,reason) => {
    if (!this.socket?.connected) throw new Error('offline');
    return this.socket.timeout(8000).emitWithAck(`meeting:${action}`, reason ? {until, reason} : {until});
  });
  private device = new Device();
  private selfId = '';
  private displayName = '';
  private roomId = '';

  private selfRole: 'host' | 'guest' = 'guest';
  private selfCanSpeak = false;
  private selfHandRaised = false;
  private quickHand?: { id: string; at: number };

  private signInDeferred = false;
  private hostEmail = '';
  private hostRoomId = '';
  private inviteCode = '';
  private roomName = '';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sendTransport: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private sendTransportPromise: Promise<any> | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private recvTransport: any = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private micProducer: any = null;
  private micDeviceId = '';
  private camDeviceId = '';
  private speakerId = '';
  private speakerChecked = false;
  private lastReactionAt = 0;
  private assistant = false;
  private audioOptions: AudioOptions = readAudioOptions(localStorage.getItem(AUDIO_OPTION_KEY));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private webcamProducer: any = null;
  private readonly screen = new ScreenShare();
  private speakEpoch = 0;
  private pendingTrack?: MediaStreamTrack;

  private remoteVideos = new Map<string, RemoteVideo>();
  private remoteAudioTracks = new Map<string, MediaStreamTrack>();
  private readonly remoteAudioStream = new MediaStream();

  private peers = new Map<string, PeerPublic>();
  private speakerIds: string[] = [];
  private dominantId: string | null = null;
  private localStream: MediaStream | null = null;

  private micMuted = false;
  private camOff = false;
  private mediaBusy = false;

  // Stage layout.
  private layoutMode: 'grid' | 'spotlight' =
    localStorage.getItem('openroom:layout') === 'spotlight' ||
    (!localStorage.getItem('openroom:layout') && window.innerWidth < 600)
      ? 'spotlight'
      : 'grid';
  private pinnedKey: string | null = null;
  private autoMainKey: string | null = null;
  private screenInGrid = false;
  private hadScreen = false;
  private spotlightActive = false;
  private galleryIndex: number | null = null;
  private galleryBudget = 6;
  private galleryRequest: string[] | null = null;
  // 'listen' asks the SFU to stop camera video for this viewer only.
  private receiveMode: 'all' | 'listen' = 'all';
  private quality?: ConnectionQuality;
  private readonly motion = new StageMotion();
  private models: TileModel[] = [];
  private readonly tiles = new Map<string, HTMLElement>();
  private moreTile: HTMLButtonElement | null = null;
  private readonly layerByConsumer = new Map<string, number>();
  private readonly visibleVideoWidths = new Map<string, number>();
  private readonly tileTrackCleanup = new WeakMap<HTMLElement, () => void>();
  private resizeFrame: number | null = null;

  // Roster + chat.
  private rosterQuery = '';
  private rosterExpanded = false;
  private readonly rosterRows: Record<RosterKind, Map<string, HTMLElement>> = {
    queue: new Map(),
    presenter: new Map(),
    listener: new Map(),
  };
  private chatUnread = 0;
  private lastChat = { peerId: '', ts: 0 };


  private readonly recordGuard = new RecordingGuardView(reason => {
    void this.stopRecording();
    toast(guardCopy[lang()].stopped[reason], { key: 'rec-stop', tone: 'warn' });
  });
  private recorder: MediaRecorder | null = null;
  private recRun?: { section:string; roomId:string; active:boolean; pending:number; failed:boolean; part:number; stream:MediaStream; name:string; room:string };
  private unsaved?: { blob: Blob; name:string };
  private recParts = new RecordingParts();
  private partLinks = new Map<number, HTMLAnchorElement>();
  private recQueue?: LocalQueue;
  private queueList: QueuedPart[] = [];
  private queueLoaded?: string;
  private recSection = '';
  private recCanvas: HTMLCanvasElement | null = null;
  private recInterval: number | null = null;
  private recAudioCtx: AudioContext | null = null;
  private recVideos = new Map<string, HTMLVideoElement>();
  private recStatus: 'idle' | 'recording' | 'saving' | 'saved' | 'failed' = 'idle';
  private recStatusTimer: number | null = null;
  private deviceCheck?: DeviceCheck;

  private captionsAllowed = false;
  private summaryGatewayReady = false;
  private captionOverlayOn = true;
  private captionState: CaptionState = { entries: [], partials: new Map() };
  private asrEnabled = false;
  private asrLang = 'vi';
  private asrStatusCode = '';
  private asrSyncEpoch = 0;
  private liveSummaryAbort: AbortController | null = null;
  private liveSummaryText = '';
  private readonly asr = new LiveTinyAsr({
    onStatus: (code) => this.setAsrStatus(code),
    onPartial: (text, spokenLang) => {
      if (!this.socket?.connected || !this.captionsAllowed || this.protectedMedia || this.rest.paused) return;
      this.socket.emit('caption:partial', { lang: spokenLang, text });
    },
    onCommit: (commit, spokenLang) => {
      if (!this.socket?.connected || !this.captionsAllowed || this.protectedMedia || this.rest.paused) return;
      this.socket.emit('caption:commit', {
        lang: spokenLang,
        text: commit.text,
        startSec: commit.startSec,
        endSec: commit.endSec,
      });
    },
    onError: (msg) => {
      this.asrEnabled = false;
      const toggle = document.getElementById('asr-toggle') as HTMLInputElement | null;
      if (toggle) toggle.checked = false;
      this.setAsrStatus(msg === 'missing-assets' || msg === 'missing-pack' ? msg : `error:${msg}`);
    },
  });
  private readonly captionTranslator = new BrowserCaptionTranslator({
    onUpdate: () => this.renderCaptions(),
  });

  constructor() {
    initI18n();
    watchMotion();
    // Re-render dynamic labels (people list, controls) when the language changes.
    document.addEventListener('openroom:lang', () => {
      for (const item of document.querySelectorAll<HTMLButtonElement>('.reaction-btn')) {
        item.title = t(`react.${item.dataset.icon}`);
        item.setAttribute('aria-label', item.title);
      }
      this.setAsrStatus(this.asrStatusCode);
      this.resetRoster();
      this.renderWaiting();
      this.requestNotice('hand');
      this.requestNotice('share');
      this.render();
    });
    this.bindUI();
    window.addEventListener('beforeunload',e=>{
      if (this.recRun || this.unsaved) {e.preventDefault();e.returnValue='';}
    });
    this.openEntry();
  }

  private openEntry(): void {
    const params = new URLSearchParams(location.search);
    const invites = params.getAll('invite');
    const invite = inviteCode(invites[0] ?? '');
    if (invites.length && (invites.length > 1 || !invite || /#activate/i.test(location.hash))) {
      history.replaceState(null, '', '/');
      this.signInDeferred = true;
      return this.invalidInvite();
    }
    if (invite) $<HTMLInputElement>('#guest-code').value = invite;
    const name = localStorage.getItem('openroom:name');
    if (name) $<HTMLInputElement>('#guest-name').value = name;
    const email = localStorage.getItem('openroom:email');
    if (email) $<HTMLInputElement>('#host-email').value = email;
    if (params.get('tab') === 'host') this.showTab('host');
    if (params.get('oidc') === 'failed') {
      this.showJoinError(t('oidc.failed'));
      $('#join-error').dataset.i18n = 'oidc.failed';
    }
    this.loadSignInOptions();
    const roomId = params.get('room');
    if (roomId && !invite) {
      void this.openOwnedRoom(roomId);
    } else if (invite && sessionStorage.getItem('openroom:guest') !== invite) {
      void this.autoJoinHost(invite);
    }
    if (invite && name && sessionStorage.getItem('openroom:guest')===invite) {
      void this.guestJoin();
    }
  }

  // ---- UI wiring ---------------------------------------------------------

  private bindUI(): void {
    $('#verify-key').onclick = () => {
      if (!this.protectedMedia) return;
      $('#compare-code').textContent = this.protectedMedia.code;
      $<HTMLDialogElement>('#compare-dialog').showModal();
    };
    $<HTMLButtonElement>('#tab-guest').addEventListener('click', () => this.showTab('guest'));
    $<HTMLButtonElement>('#tab-host').addEventListener('click', () => this.showTab('host'));
    this.deviceCheck = new DeviceCheck(document, { t });
    this.quality = new ConnectionQuality({
      getTransport: () => this.recvTransport,
      getSendTransport: () => this.sendTransport,
      onSample: (sample) => this.renderQuality(sample),
    });

    $('#waiting-cancel').addEventListener('click', () => this.cancelWait?.());
    $<HTMLButtonElement>('#guest-join').addEventListener('click', () => void this.guestJoin());
    $<HTMLInputElement>('#guest-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.guestJoin();
    });
    $<HTMLInputElement>('#guest-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.guestJoin();
    });

    const login = $<HTMLFormElement>('#host-step-email');
    login.addEventListener('submit', e => {
      e.preventDefault();
      if ($('#member-password-fields').classList.contains('hidden')) {
        if (!login.classList.contains('hidden')) $('#host-send-otp').click();
        return;
      }
      void this.memberLogin();
    });
    for (const id of ['host-email', 'member-password']) {
      $('#' + id).addEventListener('input', () => this.memberFeedback(id, ''));
    }
    $<HTMLButtonElement>('#host-send-otp').addEventListener('click', () => void this.hostSendOtp());
    $<HTMLButtonElement>('#host-verify').addEventListener('click', () => void this.hostVerifyOtp());
    $<HTMLButtonElement>('#host-resend').addEventListener('click', () => void this.hostSendOtp());
    $<HTMLButtonElement>('#host-create-room').addEventListener('click', () => void this.hostCreateRoom());
    $<HTMLButtonElement>('#host-copy').addEventListener('click', async () => {
      const link = $('#host-invite-url').textContent;
      if (!link) return;
      try {
        await navigator.clipboard.writeText(link);
        this.showJoinError(t('toast.copied'), false);
      } catch { this.showJoinError(t('invite.copyFailed')); }
    });
    $<HTMLButtonElement>('#host-join-room').addEventListener('click', () => void this.hostJoinRoom());
    $<HTMLButtonElement>('#invite-send').addEventListener('click', () => void this.sendInvites());
    $<HTMLInputElement>('#host-otp').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') void this.hostVerifyOtp();
    });

    $<HTMLButtonElement>('#raise-hand-btn').addEventListener('click', () => this.raiseHand());
    $('#finish-speaking-btn').addEventListener('click', () => {
      if (this.selfRole !== 'guest' || !this.selfCanSpeak || !this.socket.connected) return;
      this.socket.emit('finish-speaking');
      this.onSpeakRevoked(true); // stop local capture immediately, even on a slow link
      $('#raise-hand-btn').focus();
    });
    $<HTMLButtonElement>('#mic-btn').addEventListener('click', () => void this.toggleMic());
    const micSelect = $<HTMLSelectElement>('#mic-select');
    micSelect.addEventListener('change', () => { if (micSelect.value) void this.switchMic(micSelect.value); });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.fillMicSelect());
    const camSelect = $<HTMLSelectElement>('#cam-select');
    camSelect.addEventListener('change', () => { if (camSelect.value) void this.switchCam(camSelect.value); });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.fillCamSelect());
    const speakerSelect = $<HTMLSelectElement>('#speaker-select');
    speakerSelect.addEventListener('change', () => { if (speakerSelect.value) void this.setSpeaker(speakerSelect.value); });
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.fillSpeakerSelect());
    this.setupAudioOptions();
    this.setupReactions();
    this.setupQa();
    this.setupPoll();
    this.setupAgenda();
    this.setupLinks();
    this.setupBoard();
    this.setupGroups();
    this.setupCaptions();
    $<HTMLButtonElement>('#cam-btn').addEventListener('click', () => void this.toggleCam());
    $<HTMLButtonElement>('#share-btn').addEventListener('click', () => void this.toggleShare());
    $<HTMLButtonElement>('#record-btn').addEventListener('click', () => void this.toggleRecording());
    const consent = $<HTMLDialogElement>('#record-consent');
    $('#record-cancel').onclick = () => consent.close();
    $('#record-confirm').onclick = () => {
      if (!consent.open) return;
      consent.close();
      void this.toggleRecording(true);
    };
    $<HTMLButtonElement>('#leave-btn').addEventListener('click', () => this.leave());
    // Observe the content box: a desktop drawer also narrows the stage.
    new ResizeObserver(([entry]) => {
      // A wide viewport exposes longer text on Tools and Receive even if
      // the panel consumes some of that width. Allow space for both labels.
      const narrow = entry.contentRect.width < 760 ||
        (entry.contentRect.width < 940 && window.matchMedia('(min-width: 1024px)').matches);
      if (this.narrowDock === narrow) return;
      this.narrowDock = narrow;
      this.placeLeaveButton();
    }).observe($('#meeting-body'));
    $('#invite-qr').addEventListener('click', () => {
      if (this.selfRole === 'host' && this.socket?.connected) showInviteQR(this.hostRoomId, this.inviteCode);
    });
    $<HTMLButtonElement>('#invite-copy').addEventListener('click', async () => {
      if (this.selfRole !== 'host' || !this.socket?.connected) return;
      const ok = await copyCode(this.inviteCode, navigator.clipboard);
      toast(t(ok ? 'invite.copied' : 'invite.copyFailed'), { key: 'copied', tone: ok ? 'ok' : 'warn', ms: 3000 });
    });
    $<HTMLButtonElement>('#toggle-layout').addEventListener('click', () => this.toggleLayout());

    $('#toggle-gallery').addEventListener('click', () => {
      if (this.selfRole !== 'host' || this.rest.paused || !this.socket?.connected) return;
      this.galleryIndex = this.galleryIndex === null ? 0 : null;
      this.renderStage();
    });
    $<HTMLButtonElement>('#receive-btn').addEventListener('click', () => {
      void this.setReceiveMode(this.receiveMode === 'all' ? 'listen' : 'all');
    });
    $<HTMLButtonElement>('#conn-btn').addEventListener('click', () => this.openConnectionInfo());
    $('#conn-x').addEventListener('click', () => $<HTMLDialogElement>('#conn-dialog').close());
    $('#conn-done').addEventListener('click', () => $<HTMLDialogElement>('#conn-dialog').close());
    $('#net-listen').addEventListener('click', () => void this.setReceiveMode('listen'));
    for (const delta of [-1, 1]) {
      $(delta < 0 ? '#gallery-prev' : '#gallery-next').addEventListener('click', () => {
        if (this.galleryIndex === null) return;
        this.galleryIndex += delta;
        this.renderStage();
      });
    }

    // Stage: one delegated listener, tiles are created and removed freely.
    const grid = $<HTMLDivElement>('#video-grid');
    grid.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('.tile-more')) return this.togglePanel('people-panel', true);
      const pin = target.closest<HTMLElement>('[data-pin]');
      if (!pin) return;
      const key = pin.closest<HTMLElement>('.tile')?.dataset.key ?? null;
      this.pinnedKey = this.pinnedKey === key ? null : key;
      if (this.pinnedKey) this.screenInGrid = false;
      this.renderStage();
    });
    new ResizeObserver(() => {
      if (this.resizeFrame !== null) return;
      this.resizeFrame = requestAnimationFrame(() => {
        this.resizeFrame = null;
        if (this.galleryIndex !== null) this.renderStage();
        else this.layoutStage();
      });
    }).observe(grid);
    document.addEventListener('visibilitychange', () => {
      if (this.rest.paused || !this.socket?.connected) return;
      if (document.hidden) this.syncVideoConsumers();
      else this.layoutStage();
    });

    $('#protect-room').addEventListener('click', () => void this.toggleProtection());
    $('#pause-entry').addEventListener('click', () => void this.toggleEntry());

    // Roster: search, paging and host actions, all delegated.
    const search = $<HTMLInputElement>('#people-search');
    search.addEventListener('input', () => {
      this.rosterQuery = search.value;
      this.renderPeople();
    });
    $<HTMLDivElement>('#people-list').addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!btn) return;
      const id = btn.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
      const act = btn.dataset.act;
      if (act === 'approve') this.approveSpeak(id);
      else if (act === 'revoke') this.revokeSpeak(id);
      else if (act === 'approve-share' || act === 'decline-share' || act === 'stop-share') {
        const shareId = btn.dataset.shareId;
        this.socket.emit(act === 'approve-share' ? act : 'stop-share', { peerId: id, shareId });
      }
      else if (act === 'dismiss') this.socket.emit('lower-hand', { peerId: id });
      else if (act === 'assistant') this.socket.emit('assistant:set', { peerId: id, on: btn.dataset.on === '1' });
      else if (act === 'remove') this.confirmRemoval(id);
      else if (act === 'all') {
        this.rosterExpanded = true;
        this.renderPeople();
      } else if (act === 'clear') {
        search.value = '';
        this.rosterQuery = '';
        this.renderPeople();
        search.focus();
      }
    });

    $<HTMLButtonElement>('#toggle-captions').addEventListener('click', () => this.togglePanel('transcript-panel'));
    $<HTMLButtonElement>('#toggle-chat').addEventListener('click', () => this.togglePanel('chat-panel'));
    $<HTMLButtonElement>('#toggle-people').addEventListener('click', () => this.togglePanel('people-panel'));
    $('#toggle-tools').addEventListener('click', () => this.togglePanel('tools-panel'));
    const closePanel = (panel: HTMLElement) => {
      this.togglePanel(null);
      document.querySelector<HTMLButtonElement>(`button[aria-controls="${panel.id}"]`)?.focus();
    };
    document.querySelectorAll<HTMLElement>('.side-panel').forEach(panel => {
      panel.querySelector('[data-close-panel]')?.addEventListener('click', () => closePanel(panel));
      panel.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
          event.stopPropagation();
          closePanel(panel);
        }
      });
    });

    const chatInput = $<HTMLInputElement>('#chat-input');
    $<HTMLButtonElement>('#chat-send').addEventListener('click', () => this.sendChat());
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.sendChat();
    });

    const asrLangSel = $<HTMLSelectElement>('#asr-lang');
    for (const item of ASR_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = item.code;
      opt.textContent = item.label;
      asrLangSel.append(opt);
    }
    this.asrLang = lang() === 'en' ? 'en' : 'vi';
    asrLangSel.value = this.asrLang;
    asrLangSel.addEventListener('change', () => {
      this.asrLang = asrLangSel.value;
      if (this.asrEnabled) void this.syncAsr();
    });
    const overlayToggle = $<HTMLInputElement>('#captions-overlay-toggle');
    overlayToggle.addEventListener('change', () => {
      this.captionOverlayOn = overlayToggle.checked;
      this.renderCaptions();
    });
    const translateSel = $<HTMLSelectElement>('#asr-translate-lang');
    const offOpt = document.createElement('option');
    offOpt.value = 'off';
    offOpt.dataset.i18n = 'asr.translateOff';
    offOpt.textContent = t('asr.translateOff');
    translateSel.append(offOpt);
    for (const item of TRANSLATE_LANGUAGES) {
      const opt = document.createElement('option');
      opt.value = item.code;
      opt.textContent = item.label;
      translateSel.append(opt);
    }
    translateSel.value = 'off';
    translateSel.disabled = !this.captionTranslator.supported;
    translateSel.addEventListener('change', () => {
      void this.captionTranslator.setTarget(translateSel.value, this.captionState.entries, true);
    });
    $<HTMLButtonElement>('#asr-translate-download').addEventListener('click', () => {
      const pair = this.captionTranslator.getState().pendingPair;
      if (pair) void this.captionTranslator.requestPairDownload(pair.source, this.captionState.entries);
    });
    const asrToggle = $<HTMLInputElement>('#asr-toggle');
    asrToggle.addEventListener('change', () => {
      this.asrEnabled = asrToggle.checked;
      void this.syncAsr();
    });
    $<HTMLButtonElement>('#captions-copy').addEventListener('click', () => void this.copyTranscript());
    $<HTMLButtonElement>('#captions-download').addEventListener('click', () => this.downloadTranscript());
    $<HTMLButtonElement>('#captions-clear').addEventListener('click', () => void this.clearTranscript());
    $<HTMLButtonElement>('#live-notes-btn').addEventListener('click', () => this.openLiveSummaryDialog());
    this.bindLiveSummaryDialog();
  }

  // Chromium may play only the first audio track attached to an element.
  // Keep the full stream for the recorder, but play each consumer separately.
  private readonly outputs = new Map<string, HTMLAudioElement>();
  private readonly blockedOutputs = new Set<HTMLAudioElement>();

  private addPlayback(id: string, track: MediaStreamTrack): void {
    const primary = $<HTMLAudioElement>('#remote-audio');
    const audio = primary.srcObject ? new Audio() : primary;
    this.outputs.set(id, audio);
    audio.autoplay = false;
    audio.srcObject = new MediaStream([track]);
    void this.fillSpeakerSelect();
    if (this.switchingSpeaker) return;
    if ((audio.sinkId ?? '') !== this.speakerId) void this.setSpeaker(this.speakerId);
    else this.playRemoteAudio();
  }

  private removePlayback(id: string): void {
    const audio = this.outputs.get(id);
    if (!audio) return;
    this.outputs.delete(id);
    audio.pause();
    audio.srcObject = null;
    this.clearPlaybackBlock(audio);
  }

  private clearPlaybackBlock(audio: HTMLAudioElement): void {
    if (this.blockedOutputs.delete(audio) && !this.blockedOutputs.size) dismissToast('audio');
  }

  // Serialize sink changes so a consumer that arrives during a switch cannot
  // start on the default speaker. Retry blocked playback inside the user click.
  private switchingSpeaker = false;
  private pendingSpeaker?: string;

  private playRemoteAudio(): void {
    if (this.switchingSpeaker) return;
    for (const audio of this.outputs.values()) {
      if (!audio.paused || (audio.sinkId ?? '') !== this.speakerId) continue;
      const stream = audio.srcObject;
      audio.play().then(() => {
        if (audio.srcObject === stream) this.clearPlaybackBlock(audio);
      }, (err: Error) => {
        if (err.name !== 'NotAllowedError' || audio.srcObject !== stream) return;
        this.blockedOutputs.add(audio);
        toast(t('toast.audio'), {
          key: 'audio', tone: 'warn', sticky: true,
          action: { label: t('toast.audio.on'), run: () => this.playRemoteAudio() },
        });
      });
    }
  }

  // One side panel at a time; the stage reserves room for it so nothing is covered.
  private togglePanel(id: string | null, forceOpen = false): void {
    $('#captions-panel').classList.add('hidden');
    for (const name of ['tools-panel', 'transcript-panel', 'chat-panel', 'people-panel']) {
      const el = $<HTMLElement>(`#${name}`);
      if (name === id && forceOpen) el.classList.remove('hidden');
      else if (name===id) el.classList.toggle('hidden');
      else el.classList.add('hidden');
    }
    const toolsOpen = !$('#tools-panel').classList.contains('hidden');
    const captionsOpen = !$<HTMLElement>('#transcript-panel').classList.contains('hidden');
    const chatOpen = !$<HTMLElement>('#chat-panel').classList.contains('hidden');
    const peopleOpen = !$<HTMLElement>('#people-panel').classList.contains('hidden');
    $<HTMLElement>('#meeting-body').classList.toggle('has-panel', toolsOpen || captionsOpen || chatOpen || peopleOpen);
    $('#toggle-tools').setAttribute('aria-pressed', String(toolsOpen));
    $<HTMLButtonElement>('#toggle-captions').setAttribute('aria-pressed', String(captionsOpen));
    $<HTMLButtonElement>('#toggle-chat').setAttribute('aria-pressed', String(chatOpen));
    $<HTMLButtonElement>('#toggle-people').setAttribute('aria-pressed', String(peopleOpen));
    if (captionsOpen) this.renderCaptions();
    if (chatOpen) {
      this.chatUnread = 0;
      const log = $<HTMLDivElement>('#chat-log');
      log.scrollTop = log.scrollHeight;
      $<HTMLInputElement>('#chat-input').focus();
    }
    if (peopleOpen) this.renderPeople();
    if (!forceOpen && id && !chatOpen) {
      const panel = document.getElementById(id);
      if (panel && !panel.classList.contains('hidden')) {
        panel.querySelector<HTMLButtonElement>('[data-close-panel]')?.focus({ preventScroll: true });
      }
    }
    this.renderBadges();
  }

  private loadSignInOptions(): void {
    this.signInDeferred = false;
    void api('/api/admin/status').then(status => {
      if (status.configured === false) return location.replace('/admin');
      if (status.accountLogin) {
        $('#member-password-fields').classList.remove('hidden');
        const otp = $('#host-send-otp');
        otp.classList.replace('primary', 'ghost');
        if (status.otp === false) otp.classList.add('hidden');
      } else if (status.otp === false) $('#host-step-email').classList.add('hidden');
      if (status.oidc) $('#oidc-login').classList.remove('hidden');
    }).catch(() => {});
  }

  private showTab(mode: 'guest' | 'host'): void {
    this.deviceCheck?.close();
    if (mode === 'host' && this.signInDeferred) this.loadSignInOptions();
    $('#tab-guest').setAttribute('aria-pressed', String(mode === 'guest'));
    $('#tab-host').setAttribute('aria-pressed', String(mode === 'host'));
    $<HTMLButtonElement>('#tab-guest').classList.toggle('active', mode === 'guest');
    $<HTMLButtonElement>('#tab-host').classList.toggle('active', mode === 'host');
    $<HTMLElement>('#guest-form').classList.toggle('hidden', mode !== 'guest');
    $<HTMLElement>('#host-form').classList.toggle('hidden', mode !== 'host');
    this.showJoinError('');
  }

  // ---- host login --------------------------------------------------------

  private memberFeedback(id: string, key: string): void {
    const message = $('#' + id + '-error');
    const field = $('#' + id);
    field.setAttribute('aria-invalid', String(!!key));
    message.hidden = !key;
    message.textContent = key ? t(key) : '';
    if (key) {
      message.dataset.i18n = key;
      field.focus();
      message.scrollIntoView({ block: 'nearest' });
    } else delete message.dataset.i18n;
  }

  private async memberLogin(): Promise<void> {
    const button = $<HTMLButtonElement>('#member-login');
    if (button.disabled) return;
    const password = $<HTMLInputElement>('#member-password');
    const otp = $<HTMLButtonElement>('#host-send-otp');
    this.showJoinError('');
    this.memberFeedback('host-email', '');
    this.memberFeedback('member-password', '');
    button.disabled = otp.disabled = true;
    try {
      const error = await memberSignIn($<HTMLInputElement>('#host-email').value, password.value, api);
      if (error) return this.memberFeedback(error === 'invalid.email' ? 'host-email' : 'member-password', error);
      password.value = '';
      sessionStorage.removeItem('openroom:guest');
      location.replace('/home');
    } finally { button.disabled = otp.disabled = false; }
  }

  private async hostSendOtp(): Promise<void> {
    const email = $<HTMLInputElement>('#host-email').value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return this.showJoinError(t('invalid.email'));
    localStorage.setItem('openroom:email', email);
    $<HTMLInputElement>('#member-password').value = '';
    this.memberFeedback('member-password', '');
    this.hostEmail = email;
    this.showJoinError(t('sending.code'), false);
    const login = $<HTMLButtonElement>('#member-login');
    if (login.disabled) return;
    login.disabled = true;
    try {
      const r = await api<{ ok?: boolean; error?: string; debugCode?: string }>('/api/auth/request-otp', {
        method: 'POST',
        body: { email },
      });
      if (r.error) return this.showJoinError(this.humanizeApiError(r.error));
      $<HTMLElement>('#host-step-email').classList.add('hidden');
      $<HTMLElement>('#host-step-otp').classList.remove('hidden');
      this.showJoinError('');
      const hint = $<HTMLElement>('#host-step-otp p');
      hint.dataset.i18n = r.debugCode ? 'host.otp.demo' : 'host.otp.hint';
      hint.textContent = t(hint.dataset.i18n);
      $<HTMLInputElement>('#host-otp').value = r.debugCode ?? '';
      $<HTMLInputElement>('#host-otp').focus();
    } catch {
      this.showJoinError(t('err.unreachable'));
    }
    finally { login.disabled = false; }
  }

  private async hostVerifyOtp(): Promise<void> {
    const code = $<HTMLInputElement>('#host-otp').value.trim();
    if (!code) return this.showJoinError(t('enter.otp'));
    this.showJoinError(t('verifying'), false);
    try {
      const r = await api<{ ok?: boolean; error?: string }>('/api/auth/verify-otp', {
        method: 'POST',
        body: { email: this.hostEmail, code },
      });
      if (r.error || !r.ok) return this.showJoinError(this.humanizeApiError(r.error ?? 'unknown'));
      sessionStorage.removeItem('openroom:guest');
      location.href = this.inviteCode ? '/?invite='+encodeURIComponent(this.inviteCode) : '/home';
    } catch {
      this.showJoinError(t('err.unreachable'));
    }
  }

  private async hostCreateRoom(): Promise<void> {
    this.showJoinError(t('creating.room'), false);
    try {
      const r = await api<{ roomId?: string; inviteCode?: string; error?: string }>('/api/rooms', {
        method: 'POST',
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

  private async openOwnedRoom(id: string): Promise<void> {
    try {
      const [me, { rooms }] = await Promise.all([
        api<{ email?: string }>('/api/auth/me'),
        api('/api/rooms'),
      ]);
      if (this.inviteCode || this.joining || this.socket?.connected) return;
      const room = rooms?.find((r: { roomId: string }) => r.roomId === id);
      if (!me.email || !room) return this.showTab('host');
      this.hostEmail = me.email;
      this.hostRoomId = id;
      this.roomName = room.name;
      this.displayName = this.hostName();
      await this.hostJoinRoom(room.e2ee);
    } catch { this.showJoinError(t('err.unreachable')); }
  }

  private async refreshInvite(): Promise<void> {
    closeInviteQR();
    const socket = this.socket;
    const id = this.hostRoomId;
    const revision = ++this.inviteRevision;
    clearTimeout(this.inviteTimer);
    this.inviteCode = '';
    $('#invite-bar').classList.add('hidden');
    $('#invite-code-display').textContent = '';
    this.renderControls();
    try {
      const { rooms } = await api('/api/rooms');
      if (socket !== this.socket || !socket.connected || revision !== this.inviteRevision) return;
      const room = rooms?.find((r: { roomId: string }) => r.roomId === id);
      if (!room || room.inviteRevoked || room.inviteExpiresAt <= Date.now()) return;
      this.inviteCode = room.inviteCode;
      $('#invite-code-display').textContent = this.inviteCode;
      $('#invite-bar').classList.remove('hidden');
      this.renderControls();
      if (room.inviteExpiresAt) this.inviteTimer = window.setTimeout(() => void this.refreshInvite(),
        Math.min(2147483647, room.inviteExpiresAt - Date.now()));
    } catch { /* Never offer a stale link when refresh fails. */ }
  }

  private invalidInvite(): void {
    this.showJoinError(t('err.invalid-invite'));
    $('#join-error').dataset.i18n = 'err.invalid-invite';
    $('#guest-code').focus();
  }

  private async guestJoin(): Promise<void> {
    if (this.joining || this.socket?.connected) return;
    const raw = $<HTMLInputElement>('#guest-code').value.trim();
    const code = inviteCode(raw);
    const name = $<HTMLInputElement>('#guest-name').value.trim();
    if (!raw) return this.showJoinError(t('enter.invite'));
    if (!code) return this.invalidInvite();
    if (!name) return this.showJoinError(t('enter.name'));
    localStorage.setItem('openroom:name', name);
    this.displayName = name;
    this.inviteCode = code;

    this.roomName = '';
    await this.connectAndJoin({ inviteCode: code, displayName: name, role: 'guest' });
  }

  private async autoJoinHost(inviteCode: string): Promise<void> {
    let roomId = '';
    let roomName = '';
    let e2ee: string | undefined;
    try {
      const me = await api<{ email?: string }>('/api/auth/me');
      if (!me.email || this.inviteCode || this.joining) return;
      this.hostEmail = me.email;
      const inv = await api<{ valid?: boolean; roomId?: string; name?: string; e2ee?: string }>(`/api/invites/${encodeURIComponent(inviteCode)}`);
      if (this.inviteCode || this.joining) return;
      this.inviteCode = inviteCode;
      if (inv.valid && inv.roomId) {
        roomId = inv.roomId;
        e2ee = inv.e2ee;
        roomName = inv.name ?? '';
      }
    } catch {
      /* fall through to host tab */
    }
    if (!roomId) {
      this.showTab('host');
      return;
    }
    if (this.joining || this.socket?.connected || this.inviteCode !== inviteCode) return;
    this.hostRoomId = roomId;
    this.roomName = roomName;
    this.displayName = this.hostName();
    await this.hostJoinRoom(e2ee);
  }

  /** The host has no profile yet, so the mailbox name stands in, capitalised. */
  private hostName(): string {
    const local = this.hostEmail.split('@')[0];
    return local.charAt(0).toUpperCase() + local.slice(1);
  }

  private async hostJoinRoom(e2ee?: string): Promise<void> {
    await this.connectAndJoin({
      e2ee,
      roomId: this.hostRoomId,
      displayName: this.displayName || this.hostName(),
      role: 'host',
    });
  }

  private async connectAndJoin(payload: Record<string, unknown>, retry = false): Promise<void> {
    if (this.joining || this.socket?.connected) return;
    this.joining = true;
    const epoch = ++this.epoch;
    if (!retry) {
      this.deviceCheck?.close();
      // The public commitment pins the requested mode across reconnects.
      try {
        if (payload.role === 'guest') {
          payload.guestSession = guestSession();
          const inv = await api<{ valid?: boolean; name?: string; e2ee?: string; error?: string }>(`/api/invites/${encodeURIComponent(this.inviteCode)}`);
          if (!inv.valid) {
            this.joining = false;
            if (inv.error === 'rate-limited') {
              this.showJoinError(t('err.rate-limited'));
              const message = $('#join-error');
              message.dataset.i18n = 'err.rate-limited';
              $('#guest-join').focus();
              message.scrollIntoView({ block: 'nearest' });
              return;
            }
            return this.showJoinError(this.humanizeError('invalid-invite'));
          }
          this.roomName = inv.name ?? '';
          payload.e2ee = inv.e2ee;
        }
        if (payload.e2ee !== undefined) {
          if (typeof payload.e2ee !== 'string') throw Error();
          const media = await ProtectedMedia.create(payload.e2ee, this.device.handlerName, () => {
            this.leave();
            this.showJoinError(t('secure.failed'));
          });
          if (!media) { this.joining = false; return; }
          this.protectedMedia = media;
          payload.e2ee = media.check;
        }
      } catch {
        this.joining = false;
        return this.showJoinError(t(payload.e2ee === undefined ? 'err.unreachable' : 'secure.failed'));
      }
    }
    const socket = this.socket = io({ transports: ['websocket','polling'], reconnection:false, timeout:8000 });
    if (!retry) this.showJoinError(t('connecting'), false);
    try {
      let admitted!: (response: unknown) => void;
      const admission = new Promise<any>(resolve => { admitted = resolve; });
      const disconnected = () => admitted({ error: 'unreachable' });
      socket.once('admission', admitted);
      socket.once('disconnect', disconnected);
      const joinSentAt = this.recordGuard.now();
      let ack = await socket.timeout(12500).emitWithAck('join',payload);
      if (epoch !== this.epoch) return;
      const challenged = payload.role === 'guest' && ack?.error === 'captcha-required';
      if (challenged) {
        this.showJoinScreen();
        this.showTab('guest');
        dismissToast('conn');
        const controller = new AbortController();
        const cancel = () => controller.abort('cancelled');
        this.cancelWait = cancel;
        try {
          ack = await retryChallenge(socket, payload, ack.captcha, controller,
            (request, signal) => solveCaptcha(request, signal, cancel));
        } finally {
          if (this.cancelWait === cancel) this.cancelWait = undefined;
        }
        if (epoch !== this.epoch) return;
        if (!socket.connected && ack?.ok) ack = { error: 'unreachable' };
      }
      const waited = ack?.waiting === true;
      if (waited) {
        this.showJoinScreen();
        this.showJoinError('');
        dismissToast('conn');
        this.cancelWait = () => admitted({ error: 'cancelled' });
        this.setWaiting(true);
        ack = await admission;
        this.cancelWait = undefined;
        this.setWaiting(false);
      }
      socket.off('admission', admitted);
      socket.off('disconnect', disconnected);
      if (epoch!==this.epoch) return;
      if (!ack?.ok) {
        this.leave();
        if (ack?.error === 'cancelled') { this.showJoinError(''); $('#guest-join').focus(); return; }
        if (payload.role==='host') this.showTab('host');
        if (challenged || ack?.error === 'entry-paused' || (payload.role === 'guest' &&
          ['captcha-expired', 'captcha-failed', 'captcha-unavailable', 'rate-limited'].includes(ack?.error))) {
          const reason = `err.${ack?.error}`;
          const key = t(reason) === reason ? 'err.captcha-failed' : reason;
          this.showJoinError(t(key));
          const message = $('#join-error');
          message.dataset.i18n = key;
          if (payload.role === 'guest') $('#guest-join').focus();
          message.scrollIntoView({ block: 'nearest' });
          return;
        }
        this.showJoinError(this.humanizeError(ack?.error ?? 'unexpected'));
        return;
      }
      if (ack.e2ee !== this.protectedMedia?.check) {
        this.leave();
        return this.showJoinError(t('secure.failed'));
      }
      $('#verify-key').classList.toggle('hidden', !this.protectedMedia);
      this.ticket = payload;
      this.roomName = ack.roomName ?? this.roomName;
      this.routerCaps = ack.routerRtpCapabilities;
      this.selfId = ack.selfId;
      this.selfRole = ack.role;
    this.syncPollForm();
    this.syncAgendaForm();
    this.syncLinksForm();
    this.syncBoardRole();
    this.requestPanels();

      this.galleryBudget = ack.activeSpeakerVideoCount ?? 6;
      this.selfCanSpeak = !!ack.canSpeak;
      this.selfHandRaised = false;
      this.peers = new Map((ack.peers ?? []).map((p: PeerPublic) => [p.id,p]));
      this.speakerIds = ack.speakers ?? [];
      this.dominantId = ack.dominant ?? null;
      this.bindSignaling();
      this.showMeeting();
      if (challenged) $('#toggle-people').focus();
      $('#recording-notice').hidden = !ack.recording;
      this.captionsAllowed = !!ack.captionsAllowed && !this.protectedMedia;
      this.summaryGatewayReady = !!ack.summaryGatewayReady && !this.protectedMedia;
      if (this.captionsAllowed && this.captionState && Array.isArray(ack.transcriptHistory)) {
        mergeCaptionEvent(this.captionState, { type: 'history', data: ack.transcriptHistory as CaptionEntry[] });
        if (this.captionTranslator && this.captionTranslator.target !== 'off') {
          for (const entry of this.captionState.entries.slice(-30)) this.captionTranslator.enqueue(entry);
        }
      }
      const label=$<HTMLElement>('#room-label');
      label.textContent = label.title = this.roomName;
      const host = this.selfRole==='host';
      this.protection = host ? ack.protection : undefined;
      this.protectionBusy = false;
      this.entry = host ? ack.entry : undefined;
      this.entryBusy = false;
      if (host) this.recordGuard.join(ack.sessionRemainingMs, joinSentAt);
      $('#invite-bar').classList.add('hidden');
      this.requests.clear();
      if (host) {
        history.replaceState(null, '', '/?room=' + encodeURIComponent(this.hostRoomId));
        void this.refreshInvite();
        if (!this.entry?.paused) for (const req of ack.waiting ?? []) this.requests.set(req.id, req.displayName);
      } else {
        history.replaceState(null,'','/?invite='+encodeURIComponent(this.inviteCode));
        try { sessionStorage.setItem('openroom:guest',this.inviteCode); } catch { /* storage blocked */ }
      }
      this.renderWaiting(!retry && this.requests.size > 0);
      this.rest.update(ack.clock,host);
      if (waited && !host) {
        toast(t('waiting.admitted'), { key: 'admitted', messageKey: 'waiting.admitted', cue: 'admitted', tone: 'ok', ms: 3600 });
      }
      this.render();
      // The preference lives in this tab; a reconnect joins a fresh peer.
      if (this.receiveMode === 'listen') {
        socket.timeout(5000).emit('receive-mode:set', { mode: 'listen' }, () => {});
      }
      if (!this.rest.paused) await this.resumeMedia();
      if (this.socket!==socket || !socket.connected) return;
      this.retryCount=0;
      dismissToast('conn');
      if (retry && !waited) toast(t('break.joined'),{key:'joined',tone:'ok'});
    } catch (err) {
      if (epoch!==this.epoch) return;
      socket.close();
      if (this.ticket) this.reconnect();
      else { this.leave(); this.showJoinError(t('conn.unreachable',{msg:(err as Error).message})); }
    } finally { if (this.socket===socket) this.joining=false; }
  }

  private setWaiting(active: boolean): void {
    $('#waiting-status').classList.toggle('hidden', !active);
    $('#guest-form').classList.toggle('hidden', active);
    $('#device-check-open').classList.toggle('hidden', active);
    for (const id of ['#tab-host', '#tab-guest']) $<HTMLButtonElement>(id).disabled = active;
    if (active) $('#waiting-cancel').focus();
  }

  private syncProtection(state: NonNullable<App['protection']>): void {
    if (this.selfRole !== 'host' || (this.protection && state.revision < this.protection.revision)) return;
    this.protection = state;
    this.renderProtection();
  }

  private renderProtection(): void {
    const state = this.protection;
    const group = $('#room-protection');
    group.hidden = !state || this.selfRole !== 'host';
    if (!state || group.hidden) return;
    const button = $('#protect-room');
    button.setAttribute('aria-pressed', String(state.active));
    button.setAttribute('aria-disabled', String(!state.allowed || this.protectionBusy));
    const text = t(state.unavailable ? 'protect.unavailable' : this.protectionBusy ? 'entry.saving' : !state.allowed
      ? (state.required ? 'protect.always' : 'protect.off') : state.active ? 'protect.on' : 'protect.auto');
    const help = $('#protect-help');
    if (help.textContent !== text) help.textContent = text;
  }

  private async toggleProtection(): Promise<void> {
    const state = this.protection, socket = this.socket;
    if (!state?.allowed || this.selfRole !== 'host' || this.protectionBusy || !socket?.connected) return;
    this.protectionBusy = true;
    this.renderProtection();
    try {
      const reply = await socket.timeout(5000).emitWithAck('protection:set', {
        active: !state.active, revision: state.revision,
      });
      if (socket !== this.socket || !socket.connected) return;
      if (reply?.protection) this.syncProtection(reply.protection);
      if (!reply?.ok && !reply?.protection) throw Error();
    } catch {
      if (socket === this.socket && socket.connected) toast(t('entry.unknown'), { tone: 'warn' });
    } finally {
      if (socket === this.socket) {
        this.protectionBusy = false;
        this.renderProtection();
      }
    }
  }

  private applyEntry(next: { paused: boolean; revision: number }): void {
    if (this.selfRole !== 'host' || (this.entry && next.revision < this.entry.revision)) return;
    this.entry = next;
    if (next.paused) {
      this.requests.clear();
      dismissToast('protection');
      const bell = $('#waiting-badge');
      for (const el of [bell, bell.querySelector('.cue-symbol')]) {
        for (const animation of el?.getAnimations?.() ?? []) animation.cancel();
      }
    }
    this.renderWaiting();
  }

  private async toggleEntry(): Promise<void> {
    const socket = this.socket, state = this.entry;
    if (!state || this.selfRole !== 'host' || !socket?.connected || this.entryBusy) return;
    this.entryBusy = true;
    this.renderEntry();
    try {
      const reply = await socket.timeout(5000).emitWithAck('entry:set', {
        paused: !state.paused, revision: state.revision,
      });
      if (socket !== this.socket || !socket.connected) return;
      if (reply?.entry) this.applyEntry(reply.entry);
      if (!reply?.ok && reply?.error !== 'stale-entry') throw Error();
    } catch {
      if (socket === this.socket && socket.connected && state === this.entry) {
        toast(t('entry.unknown'), { tone: 'warn' });
      }
    } finally {
      if (socket === this.socket) {
        this.entryBusy = false;
        this.renderEntry();
      }
    }
  }

  private renderEntry(): void {
    this.renderProtection();
    const panel = $('#entry-control');
    const state = this.entry;
    panel.hidden = this.selfRole !== 'host' || !state || !this.socket?.connected;
    if (panel.hidden || !state) return;
    const button = $('#pause-entry');
    button.setAttribute('aria-pressed', String(state.paused));
    button.setAttribute('aria-disabled', String(this.entryBusy));
    const help = $('#entry-help');
    const text = t(this.entryBusy ? 'entry.saving' : state.paused ? 'entry.closed' : 'entry.open');
    if (help.textContent !== text) help.textContent = text;
  }

  private renderWaiting(arrival = false): void {
    this.renderEntry();
    const list = $('#waiting-requests');
    // The server appends single-use IDs in arrival order. Never detach a
    // surviving row: its focus and pending decision belong to that ID.
    const rows = new Map(Array.from(list.children, el => [(el as HTMLElement).dataset.id, el]));
    for (const [id, row] of rows) {
      if (id && this.requests.has(id)) continue;
      if (row.contains(document.activeElement)) $('#people-search').focus();
      row.remove();
    }
    $('#waiting-list').classList.toggle('hidden', !this.requests.size);
    for (const [id, name] of this.requests) {
      let row = rows.get(id);
      if (!row) {
        row = this.waitingRow(id);
        list.append(row);
      }
      const [label, admit, reject] = row.children;
      if (label.textContent !== name) label.textContent = name;
      for (const button of [admit, reject]) {
        const text = t(button === admit ? 'waiting.admit' : 'waiting.reject');
        if (button.textContent !== text) button.textContent = text;
        button.setAttribute('aria-label', `${text}: ${name}`);
      }
    }
    const count = this.requests.size;
    const badge = $('#waiting-badge');
    this.renderBadges();
    if (!count) return dismissToast('admission');
    const text = t('waiting.count', { n: String(count) });
    const action = { label: t('toast.view'), run: () => {
      if (!this.requests.size || !this.socket.connected) return;
      this.togglePanel('people-panel', true);
      $('#waiting-list').scrollTop = 0;
    } };
    if (!updateToast('admission', text, action, arrival) && arrival) {
      toast(text, { key: 'admission', cue: 'admission', action });
    }
    if (arrival) signal(badge, 'bell');
  }

  private waitingRow(id: string): HTMLElement {
    const row = document.createElement('div');
    row.dataset.id = id;
    row.append(document.createElement('span'));
    const socket = this.socket;
    const current = () => row.isConnected && this.requests.has(id) && socket === this.socket && socket.connected;
    for (const admit of [true, false]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = admit ? 'tonal compact' : 'ghost compact';
      button.onclick = async () => {
        if (!current() || button.disabled || (this.selfRole !== 'host' && !this.assistant)) return;
        const busy = (value: boolean) => {
          row.setAttribute('aria-busy', String(value));
          for (const b of row.querySelectorAll('button')) b.disabled = value;
        };
        busy(true);
        try {
          const result = await socket.timeout(5000).emitWithAck('waiting:decide', { id, admit });
          // A successful decision removes the row via waiting:remove.
          if (result.ok || !current()) return;
          toast(this.humanizeError(result.error), { tone: 'warn' });
        } catch {
          if (!current()) return;
          toast(t('err.unreachable'), { tone: 'warn' });
        }
        busy(false);
      };
      row.append(button);
    }
    return row;
  }

  private confirmRemoval(id: string): void {
    const target = this.peers.get(id);
    const socket = this.socket;
    if (!socket?.connected || this.selfRole !== 'host' || target?.role !== 'guest') return;
    const dialog = $<HTMLDialogElement>('#remove-dialog');
    if (dialog.open) return;
    const confirm = $<HTMLButtonElement>('#remove-confirm');
    const error = $('#remove-error');
    const cancel = $<HTMLButtonElement>('#remove-cancel');
    error.hidden = true;
    confirm.disabled = false;
    $('#remove-detail').textContent = t('remove.detail', { name: target.displayName });
    cancel.onclick = () => dialog.close();
    const submit = async () => {
      if (confirm.disabled) return;
      confirm.disabled = true;
      if (socket !== this.socket || !socket.connected || !this.peers.has(id)) {
        error.textContent = t('remove.gone');
        error.hidden = false;
        return;
      }
      let result;
      try { result = await socket.timeout(5000).emitWithAck('participant:remove', { peerId: id }); }
      catch { /* An expired acknowledgement does not prove that the user stayed. */ }
      if (!dialog.open || confirm.onclick !== submit || socket !== this.socket) return;
      if (result?.ok) {
        dialog.close();
        $('#people-search').focus();
      } else {
        error.textContent = t(result?.error === 'not-guest' ? 'remove.gone' : 'remove.error');
        error.hidden = false;
        cancel.focus();
      }
    };
    confirm.onclick = submit;
    dialog.showModal();
  }

  private async openMedia(): Promise<void> {
    const epoch=this.epoch;
    const device=this.device=new Device();
    await device.load({routerRtpCapabilities:this.routerCaps});
    if (epoch!==this.epoch) return;
    await this.setupRecvTransport();
    if (epoch!==this.epoch) return;
    if (this.selfCanSpeak) {
      await this.ensureSendTransport();

    }
    this.render();
  }
  private routerCaps: any;

  private reconnect(connectionLost = false): void {
    if (!this.ticket || this.retry) return;
    this.joining=false;
    this.socket.removeAllListeners(); this.socket.close();
    this.stopCaptions();
    this.releaseMedia();
    this.recordGuard.leave();
    this.rest.offline();
    if (connectionLost) this.motion.loss($(this.rest.paused ? '#break-view' : '#video-grid'), this.retryCount);
    toast(t('break.retry'),{key:'conn',tone:'warn',sticky:true});
    const wait = Math.min(30000,1000 * 2 ** Math.min(5,this.retryCount++)) + Math.random()*900;
    this.retry=window.setTimeout(()=>{
      this.retry=undefined;
      if (this.ticket) void this.connectAndJoin(this.ticket,true);
    },wait);
  }

  private releaseMedia(): void {
    if (!this.socket?.connected) {
      this.requests.clear();
      this.renderWaiting();
      dismissToast('hand');
      dismissToast('protection');
      dismissToast('admitted');
      dismissToast('speak');
    }
    dismissToast('share');
    $<HTMLDialogElement>('#remove-dialog').close();
    $<HTMLDialogElement>('#record-consent').close();
    this.epoch++;
    this.mediaRebuilt = undefined;
    this.allocationIds = undefined;
    this.earlyConsumers?.clear();
    if (this.recStatus==='recording') void this.stopRecording();
    this.stopLocalMedia();
    this.sendTransport?.close(); this.recvTransport?.close();
    this.sendTransport=this.recvTransport=null;
    this.sendTransportPromise=null;
    dismissToast('media-send'); dismissToast('media-recv');
    this.clearReceivedMedia();
    if (this.resizeFrame !== null) { cancelAnimationFrame(this.resizeFrame); this.resizeFrame = null; }
    this.speakerIds=[]; this.dominantId=null;
    this.galleryIndex = null;
    this.galleryRequest = null;
    $('#gallery-controls').hidden = true;
    this.models=[];
    for (const tile of this.tiles.values()) this.dropTile(tile);
    this.tiles.clear();this.moreTile?.remove();
    this.mediaBusy=false;
    dismissToast('media'); dismissToast('audio');
    this.renderControls();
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
    delete el.dataset.i18n;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
    el.classList.toggle('error', isError);
  }

  private showMeeting(): void {
    this.showJoinError('');
    this.deviceCheck?.close();
    this.quality?.start();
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
      if (this.recRun?.active) this.recordGuard.check(this.hasGuests());
      this.render();
      this.syncGroupUi();
    });
    this.socket.on('peerLeft', (peerId: string) => {
      const departed = this.peers.get(peerId);
      this.peers.delete(peerId);
      if (departed?.handRaised) this.requestNotice('hand');
      if (departed?.shareId) this.requestNotice('share');
      if (this.recRun?.active) this.recordGuard.check(this.hasGuests());
      this.render();
      this.syncGroupUi();
    });
    this.socket.on('peerUpdated', (p: PeerPublic) => {
      const previous = this.peers.get(p.id);
      if (!previous) return; // update for someone who already left
      this.peers.set(p.id, p);
      // The server owns the hand state (a host can dismiss the request).
      if (p.id === this.selfId) {
        this.selfHandRaised = p.handRaised;
        if (this.selfRole === 'guest') {
          if (!p.shareApproved) this.screen.reset();
          else if (!previous.shareApproved || previous.shareId !== p.shareId) this.screen.allow(p.shareId);
        }
      }
      this.render();
      if (p.id === this.selfId && p.shareId && p.shareId !== previous.shareId && !p.shareApproved) {
        signal($('#share-btn'), 'share');
      }
      // hand-raised precedes peerUpdated. Use just the authoritative delta
      // for both queues, so the toast can never act on an unconfirmed hand.
      if (p.handRaised !== previous.handRaised || p.handRaisedAt !== previous.handRaisedAt) {
        this.requestNotice('hand', p.handRaised);
      }
      if (p.shareId !== previous.shareId || p.shareApproved !== previous.shareApproved) {
        this.requestNotice('share', !!p.shareId && !p.shareApproved);
      }
    });
    this.socket.on('speakers', (data: { peerIds: string[] }) => {
      this.speakerIds = data.peerIds;
      this.render();
    });
    this.socket.on('dominantSpeaker', (data: { peerId: string | null }) => {
      this.dominantId = data.peerId;
      this.render();
    });
    this.socket.on('reaction:show', (msg: { peerId: string; displayName: string; icon: ReactionIcon; ts: number }) => this.showReaction(msg));
    this.socket.on('questions', (list: QaItem[]) => this.renderQuestions(list));
    this.socket.on('poll', (data: { poll: PollView | null; mine: string | null }) => this.renderPoll(data.poll, data.mine));
    this.socket.on('group:invite', (data: { groupId: string; name: string }) => {
      if (!data?.groupId) return;
      this.groupInvite = { groupId: data.groupId, name: data.name ?? '' };
      this.syncGroupUi();
    });
    // RP-42: a closed main room cannot be returned to, so the guest leaves the
    // meeting instead of sitting in a group that no longer belongs anywhere.
    this.socket.on('group:closed', (data?: { reason?: string }) => {
      if (data?.reason === 'main-closed') {
        this.group = null;
        this.groupTimer = null;
        this.syncGroupUi();
        this.leave();
        return;
      }
      this.groupTimer = null;
      if (this.group) void this.leaveGroup();
    });
    this.socket.on('group:timer', (data: { endsAt: number; secondsLeft: number } | null) => {
      this.groupTimer = data?.endsAt ? { endsAt: data.endsAt } : null;
      this.syncGroupUi();
      this.updateGroupTimer();
    });
    // RP-47: the room is told when someone turns captions on or off, and sees
    // only the text that was transcribed after consent.
    this.socket.on('caption:state', (data: { peerId: string; name: string; on: boolean }) => {
      if (!data?.peerId) return;
      toast(t(data.on ? 'captions.peerOn' : 'captions.peerOff', { name: data.name ?? '' }), { key: `captions-${data.peerId}`, tone: 'info' });
      if (data.peerId === this.selfId && !data.on && this.captionOn) this.stopCaptions();
    });
    this.socket.on('caption:text', (data: { peerId: string; name: string; text: string; lang?: string }) => {
      if (!data?.text) return;
      this.captionLines = [...this.captionLines.slice(-2), { name: data.name ?? '', text: data.text }];
      this.syncCaptionUi();
    });
    this.socket.on('caption:translation', (data: { peerId: string; name: string; text: string; lang?: string }) => {
      if (!data?.text || !this.captionLines.length) return;
      const last = this.captionLines[this.captionLines.length - 1];
      if (last.name !== (data.name ?? '')) return;
      this.captionLines = [...this.captionLines.slice(0, -1), { ...last, translation: data.text, failed: false }];
      this.syncCaptionUi();
    });
    this.socket.on('caption:translation-failed', (data: { peerId: string; lang?: string }) => {
      if (!this.captionLines.length) return;
      const last = this.captionLines[this.captionLines.length - 1];
      this.captionLines = [...this.captionLines.slice(0, -1), { ...last, failed: true }];
      this.syncCaptionUi();
    });
    this.socket.on('caption:translate', (data: { peerId: string; name: string; lang: string | null }) => {
      if (!data?.peerId) return;
      toast(t('captions.peerTranslate', { name: data.name ?? '' }), { key: `captions-tr-${data.peerId}`, tone: 'info' });
    });
    this.socket.on('group:warning', (data: { secondsLeft: number }) => {
      if (data?.secondsLeft) toast(t('group.timerWarn', { n: String(data.secondsLeft) }), { key: 'group', tone: 'warn' });
    });
    this.socket.on('annot', (data: { producerId: string; strokes: { id: string; color: string; width: number; points: [number, number][] }[] }) => {
      if (data?.producerId) {
        if (data.strokes?.length) this.annotations.set(data.producerId, data.strokes);
        else this.annotations.delete(data.producerId);
      }
      this.renderStage();
    });
    this.socket.on('pointer', (data: { peerId: string; x: number; y: number; active: boolean }) => {
      if (!data.active) this.pointers.delete(data.peerId);
      else this.pointers.set(data.peerId, { x: data.x, y: data.y });
      this.renderStage();
    });
    this.socket.on('board', (data: { strokes: { id: string; color: string; width: number; points: [number, number][] }[]; images: { id: string; x: number; y: number; w: number; h: number; data: string }[] }) => { this.boardStrokes = data.strokes; this.boardImages = data.images ?? []; this.renderBoard(); });
    this.socket.on('links', (data: { links: { id: string; title: string; url: string }[] }) => { this.pinnedLinks = data.links; this.renderLinks(); });
    this.socket.on('agenda', (data: { items: { id: string; title: string; presenter: string; minutes: number }[]; elapsedMs: number }) => this.applyAgenda(data));
    this.socket.on('assistant:state', (data: { assistant: boolean }) => { this.assistant = data.assistant === true; this.renderWaiting(); this.renderPeople(); });
    this.socket.on('assistant:changed', (data: { peerId: string; assistant: boolean }) => {
      const peer = this.peers.get(data.peerId);
      if (!peer) return;
      (peer as unknown as { assistant?: boolean }).assistant = data.assistant === true;
      // An existing roster row is not rebuilt by syncRows, so drop it and let
      // renderPeople draw it again with the new label and aria-pressed.
      for (const map of Object.values(this.rosterRows)) {
        const row = map.get(data.peerId);
        if (row) { row.remove(); map.delete(data.peerId); }
      }
      this.renderPeople();
    });
    this.socket.on('chat', (msg: { peerId: string; displayName: string; text: string; ts: number }) => {
      this.addChatMessage(msg);
    });
    this.socket.on('caption:partial', (data: { peerId: string; displayName: string; lang: string; text: string; ts: number }) => {
      if (!this.captionsAllowed || this.protectedMedia) return;
      mergeCaptionEvent(this.captionState, { type: 'partial', data });
      this.renderCaptions();
    });
    this.socket.on('caption:commit', (data: CaptionEntry) => {
      if (!this.captionsAllowed || this.protectedMedia) return;
      mergeCaptionEvent(this.captionState, { type: 'commit', data });
      this.captionTranslator?.enqueue(data);
      this.renderCaptions();
    });
    this.socket.on('caption:clear', () => {
      mergeCaptionEvent(this.captionState, { type: 'clear' });
      this.renderCaptions();
    });

    this.socket.on('newConsumer', (data: any) => void this.onNewConsumer(data));
    this.socket.on('consumerClosed', (data: { consumerId: string }) => this.onConsumerClosed(data.consumerId));
    this.socket.on('consumerPaused', (data: { consumerId: string }) => this.onConsumerPaused(data.consumerId, true));
    this.socket.on('consumerResumed', (data: { consumerId: string }) => this.onConsumerPaused(data.consumerId, false));
    this.socket.on('producerClosed', (data: { peerId: string; producerId: string }) => this.render());

    // Lobby events are only sent to hosts and assistants, so these listeners
    // are registered for everyone: an assistant is not known at join time.
    this.socket.on('entry:state', state => this.applyEntry(state));
    this.socket.on('waiting:add', ({ id, displayName }) => {
      if (this.entry?.paused || this.requests.has(id)) return;
      this.requests.set(id, displayName);
      this.renderWaiting(true);
    });
    this.socket.on('waiting:remove', ({ id }) => {
      if (this.requests.delete(id)) this.renderWaiting();
    });
    if (this.selfRole === 'host') {
      this.socket.on('invite:changed', () => void this.refreshInvite());
      this.socket.on('protection:state', state => this.syncProtection(state));
      this.socket.on('protection:alert', ({ count }) => {
        if (this.entry?.paused || this.selfRole !== 'host') return;
        const message = t('protect.alert', { n: String(count) });
        if (!updateToast('protection', message)) toast(message, { key: 'protection', tone: 'warn' });
      });
    }

    // Raise-hand / speak permission.
    this.socket.on('hand-lowered', () => {
      this.selfHandRaised = false;
      toast(t('toast.lowered'), { key: 'speak', tone: 'warn' });
      this.render();
    });
    this.socket.on('speak-approved', () => void this.onSpeakApproved());
    this.socket.on('speak-revoked', data => this.onSpeakRevoked(!!data?.voluntary));
    this.socket.on('share-revoked', data => {
      toast(t(data?.approved ? 'share.stopped' : 'share.declined'), { key: 'share', tone: 'warn' });
    });

    this.socket.on('participant:removed', () => {
      this.leave();
      this.inviteCode = '';
      history.replaceState(null, '', '/');
      $<HTMLInputElement>('#guest-code').value = '';
      this.showTab('guest');
      this.showJoinError(t('remove.notice'));
      $('#join-error').dataset.i18n = 'remove.notice';
    });
    this.socket.on('session:ended', () => {
      this.leave();
      this.showTab('host');
      this.showJoinError(t('session.ended'));
    });
    this.socket.on('disconnect', (reason: string) => {
      closeInviteQR();
      if (reason === 'io client disconnect') return; // we left on purpose
      if (reason === 'io server disconnect') {
        this.leave();
        this.showJoinError(t('err.unreachable'));
        return;
      }
      this.reconnect(true);
    });
    this.socket.on('recording:state', (active: boolean) => {
      $('#recording-notice').hidden = !active;
    });
    this.socket.on('meeting:ended', () => {
      this.leave(); this.showJoinError(t('break.ended'));
    });
    this.socket.on('meeting:state', (clock:Clock) => {
      const wasPaused = this.rest.paused;
      this.rest.update(clock,this.selfRole==='host');
      this.motion.breakChange($('#video-grid'), $('#break-view'), wasPaused, this.rest.paused);
      if (clock.pause) {
        this.releaseMedia(); dismissToast('hand');
        this.togglePanel(null);
        if (this.selfRole==='host') $('#break-resume').focus({preventScroll:true});
      } else if (wasPaused) {
        toast(t('break.restart'),{key:'speak',tone:'ok'});
        void this.resumeMedia();
      }
      this.render();
    });
  }

  private requestNotice(kind: 'hand' | 'share', arrival = false): void {
    if (this.selfRole !== 'host' || this.rest.paused || !this.socket?.connected) return;
    const hand = kind === 'hand';
    const queue = [...this.peers.values()].filter(p => hand ? p.handRaised : p.shareId && !p.shareApproved);
    const first = queue[0];
    if (!first) return dismissToast(kind);
    const text = queue.length === 1
      ? t(hand ? 'toast.hand' : 'share.asked', { name: first.displayName })
      : t(hand ? 'toast.hands' : 'share.count', { n: String(queue.length) });
    const review = { label: t('toast.view'), run: () => {
      if (!this.socket.connected || this.rest.paused) return;
      this.rosterQuery = $<HTMLInputElement>('#people-search').value = '';
      this.togglePanel('people-panel', true);
      $('#people-list').querySelector(hand ? '[data-sec="queue"]' : '[data-act="approve-share"]')
        ?.scrollIntoView({ block: 'nearest' });
    } };
    // Retain the intentional one-hand shortcut, never turn a focused View
    // button into a grant when a group shrinks, or retarget an old grant.
    if (hand && queue.length > 1) this.quickHand = undefined;
    const approve = { label: t('approve'), run: () => {
      const current = this.peers.get(first.id);
      if (this.socket.connected && !this.rest.paused && current?.handRaised &&
          current.handRaisedAt === first.handRaisedAt) this.approveSpeak(first.id);
    } };
    const quick = hand && this.quickHand?.id === first.id && this.quickHand.at === first.handRaisedAt;
    if (!updateToast(kind, text, quick ? approve : review, arrival) && arrival) {
      const single = hand && queue.length === 1;
      if (single) this.quickHand = { id: first.id, at: first.handRaisedAt };
      toast(text, { key: kind, cue: kind, action: single ? approve : review });
    }
    if (arrival) signal($(hand ? '#hands-badge' : '#share-badge'), kind);
  }

  private async onSpeakApproved(): Promise<void> {
    if (this.selfCanSpeak) return;
    this.selfCanSpeak = true;
    this.selfHandRaised = false;
    dismissToast('admitted');
    toast(t('toast.approved'), { key: 'speak', messageKey: 'toast.approved', tone: 'ok', cue: 'speak' });
    this.renderControls();
    micHalo($('#mic-btn'));
    const epoch = this.epoch;
    try {
      if (['failed', 'disconnected'].includes(this.sendTransport?.connectionState)) {
        await this.rebuildTransport('send', this.sendTransport);
      } else {
        await this.ensureSendTransport();
      }
      // Granting permission never starts capture for another participant.
    } catch (err) {
      if (epoch === this.epoch && !this.rest.paused && this.selfCanSpeak && this.socket.connected) {
        this.mediaRetry('send', () => this.ensureSendTransport());
      }
    }
    this.render();
  }

  private onSpeakRevoked(voluntary: boolean): void {
    dismissToast('share');
    dismissToast('media-send');
    this.selfCanSpeak = false;
    this.stopLocalMedia();
    if (voluntary) dismissToast('speak');
    else toast(t('toast.revoked'), { key: 'speak', tone: 'warn' });
    this.render();
  }

  private async onNewConsumer(data: any): Promise<void> {
    if (this.rest.paused) return;
    // Notifications may precede a retried createTransport acknowledgement.
    if (!this.recvTransport) {
      if (this.allocationIds?.recv) (this.earlyConsumers ??= new Map()).set(data.consumerId, data);
      return;
    }
    const epoch=this.epoch;
    this.pendingConsumers.add(data.consumerId);
    try {
      const consumer = await this.recvTransport.consume({
        onRtpReceiver: this.protectedMedia?.bind(false, data.appData?.mediaType, data.peerId),
        id: data.consumerId,
        producerId: data.producerId,
        kind: data.kind,
        rtpParameters: data.rtpParameters,
      });
      if (this.epoch!==epoch || !this.pendingConsumers.delete(data.consumerId)) { consumer.close(); return; }
      this.consumers.set(data.consumerId,consumer);
      if (data.kind === 'audio') {
        this.remoteAudioTracks.set(data.consumerId, consumer.track);
        this.remoteAudioStream.addTrack(consumer.track);
        this.addPlayback(data.consumerId, consumer.track);
      } else {
        this.remoteVideos.set(data.consumerId, {
          consumerId: data.consumerId,
          producerId: data.producerId,
          peerId: data.peerId,
          appData: data.appData ?? {},
          track: consumer.track,
          paused: !!data.producerPaused,
          clientPaused: !!data.paused,
        });
        this.render();
      }
    } catch (err) {
      this.pendingConsumers.delete(data.consumerId);
      if (epoch===this.epoch) console.error('consume failed', err);
    }
  }

  private onConsumerClosed(consumerId: string): void {
    this.earlyConsumers?.delete(consumerId);
    this.pendingConsumers.delete(consumerId);
    this.consumers.get(consumerId)?.close(); this.consumers.delete(consumerId);
    const audio = this.remoteAudioTracks.get(consumerId);
    if (audio) {
      this.removePlayback(consumerId);
      this.remoteAudioStream.removeTrack(audio);
      this.remoteAudioTracks.delete(consumerId);
    }
    this.layerByConsumer.delete(consumerId);
    this.visibleVideoWidths.delete(consumerId);
    if (this.remoteVideos.delete(consumerId)) this.render();
  }

  private onConsumerPaused(consumerId: string, paused: boolean): void {
    const pending = this.earlyConsumers?.get(consumerId);
    if (pending) pending.producerPaused = paused;
    const v = this.remoteVideos.get(consumerId);
    if (v) {
      v.paused = paused;
      this.render();
    }
  }

  // ---- transports --------------------------------------------------------

  private async resumeMedia(): Promise<void> {
    const epoch = this.epoch;
    try {
      await this.openMedia();
    } catch {
      if (epoch !== this.epoch || this.rest.paused || !this.socket.connected) return;
      if (!this.recvTransport) this.mediaRetry('recv', () => this.resumeMedia());
      else if (this.selfCanSpeak) this.mediaRetry('send', () => this.ensureSendTransport());
    }
  }

  private mediaRetry(direction: 'send' | 'recv', repair: () => Promise<void>): void {
    const epoch = this.epoch;
    const key = `media-${direction}`;
    const current = () => epoch === this.epoch && this.socket.connected && !this.rest.paused &&
      (direction === 'recv' || this.selfCanSpeak);
    toast(t('rtc.failed'), { key, messageKey: 'rtc.failed', sticky: true, tone: 'warn',
      action: { label: t('home.retry'), run: () => {
        if (!current()) return;
        void repair().then(() => { if (current()) this.render(); }, () => {
          if (current()) this.mediaRetry(direction, repair);
        });
      } },
    });
  }

  private clearReceivedMedia(): void {
    this.consumers.clear(); this.pendingConsumers.clear();
    for (const track of this.remoteAudioStream.getTracks()) this.remoteAudioStream.removeTrack(track);
    for (const id of this.outputs.keys()) this.removePlayback(id);
    this.remoteVideos.clear();this.remoteAudioTracks.clear();this.layerByConsumer.clear();
    this.visibleVideoWidths.clear();
  }

  // A new port is the last resort. Never acquire devices here: a full sender
  // replacement stops the old captures and leaves the restart to the user.
  private async rebuildTransport(direction: 'send' | 'recv', failed: types.Transport): Promise<void> {
    const epoch = this.epoch;
    const socket = this.socket;
    const sending = direction === 'send';
    const current = () => epoch === this.epoch && this.socket === socket && socket.connected && !this.rest.paused;
    const slot = () => sending ? this.sendTransport : this.recvTransport;
    if (!current() || slot() !== failed) return;
    const key = `media-${direction}`;
    const automatic = sending || !this.mediaRebuilt?.[direction];
    (this.mediaRebuilt ??= {})[direction] = true;
    if (this.allocationIds) delete this.allocationIds[direction];
    if (sending) {
      this.stopCaptions();
      this.stopLocalMedia();
      this.sendTransport = null;
    } else {
      this.recvTransport = null;
      this.clearReceivedMedia();
    }
    failed.close();
    this.render();
    const repair = async () => {
      if (!current() || slot()) return;
      try {
        const reply = await socket.timeout(5000).emitWithAck('resetMedia', { direction, transportId: failed.id });
        if (!current() || slot()) return;
        // A lost reset acknowledgement can leave the slot already empty.
        if (!reply?.ok && reply?.error !== 'transport-not-found') throw Error('reset failed');
        if (sending && !this.selfCanSpeak) return;
        if (sending) await this.ensureSendTransport();
        else await this.setupRecvTransport();
        if (!current()) return;
        if (sending && this.selfCanSpeak) toast(t('rtc.off'), { key, messageKey: 'rtc.off', tone: 'warn' });
        this.render();
      } catch {
        if (!current() || slot() || (sending && !this.selfCanSpeak)) return;
        this.mediaRetry(direction, repair);
      }
    };
    if (automatic) await repair();
    else this.mediaRetry(direction, repair);
  }

  private async setupRecvTransport(): Promise<void> {
    await this.createTransport('recv');
  }

  private async ensureSendTransport(): Promise<void> {
    if (this.sendTransport) return;
    if (!this.sendTransportPromise) {
      const pending = this.createTransport('send');
      this.sendTransportPromise = pending;
      const clear = () => {
        if (this.sendTransportPromise === pending) this.sendTransportPromise = null;
      };
      void pending.then(clear, clear);
    }
    await this.sendTransportPromise;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private createTransport(direction: 'send' | 'recv'): Promise<any> {
    return new Promise((resolve, reject) => {
      const requests = this.allocationIds ??= {};
      const requestId = requests[direction] ??= crypto.getRandomValues(new Uint32Array(3)).join('-');
      const payload: any = { direction, requestId };
      if (direction === 'recv') payload.rtpCapabilities = this.device.rtpCapabilities;
      const epoch=this.epoch;
      const socket = this.socket;
      const allocate = (retry: boolean): void => {
        socket.timeout(10000).emit('createTransport', payload, (err: Error | null, resp: any) => {
          if (err && retry && epoch === this.epoch && socket.connected) return allocate(false);
          if (err || epoch!==this.epoch) return reject(err || new Error('cancelled'));
          try {
            if (resp?.error) return reject(new Error(resp.error));
            const options = {
              id: resp.id,
              iceParameters: resp.iceParameters,
              iceCandidates: resp.iceCandidates,
              dtlsParameters: resp.dtlsParameters,
              sctpParameters: resp.sctpParameters,
              // Only servers the operator configured (ideally their own TURN);
              // undefined by default so no third party sees participant IPs.
              iceServers: resp.iceServers,
              iceTransportPolicy: resp.iceTransportPolicy,
            };
            const transport =
              direction === 'send'
                ? this.device.createSendTransport(options)
                : this.device.createRecvTransport(options);

            renewTurn(transport, this.socket, resp.turnRefreshMs);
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

            recoverIce(transport, this.socket,
              () => epoch === this.epoch && !this.rest.paused &&
                (direction === 'send' ? this.selfCanSpeak && this.sendTransport === transport : this.recvTransport === transport),
              () => void this.rebuildTransport(direction, transport),
            );
            transport.on('connectionstatechange', state => {
              if (state === 'connected' && epoch === this.epoch && this.mediaRebuilt) delete this.mediaRebuilt[direction];
            });
            // Assign synchronously before resolve so queued newConsumer events in the
            // same packet batch immediately observe this.recvTransport.
            if (direction === 'send') this.sendTransport = transport;
            else {
              this.recvTransport = transport;
              this.earlyConsumers?.forEach(data => void this.onNewConsumer(data));
              this.earlyConsumers?.clear();
            }
            dismissToast(`media-${direction}`);
            resolve(transport);
          } catch (error) { reject(error); }
        });
      };
      allocate(true);
    });
  }

  // ---- local media -------------------------------------------------------

  private protectedOptions(source: 'mic' | 'webcam' | 'screen') {
    if (!this.protectedMedia) return {};
    const mime = source === 'mic' ? 'audio/opus' : 'video/vp8';
    const codec = this.device.rtpCapabilities.codecs?.find(c => c.mimeType.toLowerCase() === mime);
    if (!codec) throw Error('Required codec unavailable');
    return { codec, onRtpSender: this.protectedMedia.bind(true, source, this.selfId) };
  }

  private async publishDevice(track: MediaStreamTrack, epoch: number): Promise<void> {
    if (epoch !== this.speakEpoch || !this.sendTransport || !this.selfCanSpeak) return track.stop();
    const mic = track.kind === 'audio';
    const source = mic ? 'mic' : 'webcam';
    if (!mic) setTrackContentHint(track, 'motion');
    this.pendingTrack = track;
    try {
      const producer = await this.sendTransport.produce({
        track,
        ...(mic ? { codecOptions: { opusStereo: true, opusDtx: true } } : {
          encodings: cameraEncodings(!!this.protectedMedia),
          codecOptions: { videoGoogleStartBitrate: 1000 },
        }),
        ...this.protectedOptions(source),
        appData: { mediaType: source },
      });
      if (epoch !== this.speakEpoch || !this.selfCanSpeak) {
        producer.close();
        if (this.socket.connected) this.socket.emit('closeProducer', { producerId: producer.id });
        return;
      }
      if (mic) {
        this.micProducer = producer;
        this.micMuted = false;
        void this.fillMicSelect();
        track.addEventListener('ended', () => {
          if (this.micProducer !== producer) return;
          this.micProducer = null;
          this.micMuted = true;
          try { producer.close(); } catch { /* noop */ }
          if (this.socket.connected) this.socket.emit('closeProducer', { producerId: producer.id });
          toast(t('mic.ended'), { key: 'media', tone: 'warn' });
          this.render();
        });
      } else {
        this.webcamProducer = producer;
        this.camOff = false;
        void this.fillCamSelect();
        track.addEventListener('ended', () => {
          if (this.webcamProducer !== producer) return;
          this.webcamProducer = null;
          try { producer.close(); } catch { /* noop */ }
          if (this.socket?.connected) this.socket.emit('closeProducer', { producerId: producer.id });
          this.localStream?.removeTrack(track);
          this.camOff = true;
          this.render();
        }, { once: true });
      }
      this.setLocalTrack(mic ? 'audio' : 'video', track);
      if (mic) void this.syncAsr();
      dismissToast('media');
    } catch (err) {
      track.stop();
      throw err;
    } finally {
      if (this.pendingTrack === track) this.pendingTrack = undefined;
    }
  }

  /** Swap one kind of track in the local stream, stopping the old one. */
  private setLocalTrack(kind: 'audio' | 'video', track: MediaStreamTrack): void {
    const keep = (this.localStream?.getTracks() ?? []).filter((x) => {
      if (x.kind !== kind) return true;
      x.stop();
      return false;
    });
    this.localStream = new MediaStream([...keep, track]);
  }

  private stopLocalMedia(): void {
    this.speakEpoch++;
    this.asrSyncEpoch++;
    void this.asr.stop(false);
    this.pendingTrack?.stop();
    this.pendingTrack = undefined;
    this.mediaBusy = false;
    this.screen.reset();
    for (const p of [this.micProducer, this.webcamProducer]) {
      if (p) {
        try {
          p.close();
        } catch {
          /* noop */
        }
      }
    }
    this.micProducer = this.webcamProducer = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.micMuted = false;
    this.camOff = false;
  }

  // ---- controls ----------------------------------------------------------

  private raiseHand(): void {
    if (!this.socket.connected || this.selfCanSpeak || this.rest.paused) return;
    dismissToast('speak');
    dismissToast('admitted');
    if (this.selfHandRaised) this.socket.emit('lower-hand', {});
    else this.socket.emit('raise-hand');
    this.selfHandRaised = !this.selfHandRaised;
    this.render();
    if (this.selfHandRaised) signal($('#raise-hand-btn'), 'hand');
  }

  private approveSpeak(peerId: string): void {
    this.socket.emit('approve-speak', { peerId });
  }

  private revokeSpeak(peerId: string): void {
    this.socket.emit('revoke-speak', { peerId });
  }

  // Six fixed SVG buttons. One press is sent, the buttons rest for the same
  // interval the server enforces, and a reaction never touches the hand queue.
  private setupReactions(): void {
    const bar = $('#reactions');
    if (!bar) return;
    bar.replaceChildren(...REACTION_ICONS.map((name) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'reaction-btn';
      button.dataset.icon = name;
      button.setAttribute('aria-label', t(`react.${name}`));
      button.title = t(`react.${name}`);
      button.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${REACTION_SVG[name]}</svg>`;
      button.addEventListener('click', () => this.sendReaction(name));
      return button;
    }));
    bar.classList.remove('hidden');
  }

  private sendReaction(icon: ReactionIcon): void {
    const now = Date.now();
    if (!reactionAllowed(this.lastReactionAt, now, REACTION_COOLDOWN_MS)) return;
    if (!this.socket?.connected) return;
    this.lastReactionAt = now;
    this.socket.emit('reaction:send', { icon });
    const bar = $('#reactions');
    if (bar) {
      bar.classList.add('resting');
      window.setTimeout(() => bar.classList.remove('resting'), REACTION_COOLDOWN_MS);
    }
  }

  private showReaction(msg: { peerId: string; displayName: string; icon: ReactionIcon; ts: number }): void {
    const layer = $('#reaction-layer');
    if (!layer || !REACTION_ICONS.includes(msg.icon)) return;
    const shownAt = Date.now();
    const bubble = document.createElement('div');
    bubble.className = 'reaction-bubble';
    bubble.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${REACTION_SVG[msg.icon]}</svg>`;
    const label = document.createElement('span');
    label.textContent = `${msg.displayName} · ${t(`react.${msg.icon}`)}`;
    bubble.append(label);
    layer.append(bubble);
    window.setTimeout(() => { if (!reactionVisible(shownAt, Date.now(), REACTION_SHOW_MS)) bubble.remove(); }, REACTION_SHOW_MS);
  }

  // Q&A panel. The list only ever arrives for peers who are in the room, so
  // a guest still waiting in the lobby sees nothing here. Only a host is
  // offered the answered toggle; the server refuses the call from anyone else.
  private setupQa(): void {
    const panel = $('#qa-panel');
    const form = $<HTMLFormElement>('#qa-form');
    if (!panel || !form) return;
    const title = $('#qa-title');
    if (title) title.textContent = t('qa.title');
    const input = $<HTMLInputElement>('#qa-input');
    if (input) input.placeholder = t('qa.placeholder');
    const send = $('#qa-send');
    if (send) send.textContent = t('qa.send');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = input?.value.trim() ?? '';
      if (!text || !this.socket?.connected) return;
      this.socket.emit('question:add', { text }, (res: { ok?: boolean; error?: string } | undefined) => {
        if (res?.error === 'slow-down') { toast(t('qa.slow'), { tone: 'warn' }); return; }
        if (res?.error === 'empty') return;
        if (input) input.value = '';
      });
    });
    panel.classList.remove('hidden');
  }

  private renderQuestions(list: QaItem[]): void {
    const host = $('#qa-list');
    if (!host) return;
    host.replaceChildren(...list.map((item) => {
      const row = document.createElement('li');
      row.className = item.answered ? 'qa-item answered' : 'qa-item';
      row.dataset.id = item.id;
      const upvote = document.createElement('button');
      upvote.type = 'button';
      upvote.className = 'qa-vote';
      upvote.dataset.id = item.id;
      upvote.setAttribute('aria-label', t('qa.vote'));
      upvote.title = t('qa.vote');
      upvote.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5l7 9H5z"/></svg><span class="qa-count">${item.votes}</span>`;
      upvote.addEventListener('click', () => {
        if (this.socket?.connected) this.socket.emit('question:vote', { id: item.id });
      });
      const who = document.createElement('span');
      who.className = 'qa-who';
      who.textContent = item.displayName;
      const text = document.createElement('span');
      text.className = 'qa-text';
      text.textContent = item.text;
      row.append(upvote, who, text);
      if (item.answered) {
        const badge = document.createElement('span');
        badge.className = 'qa-badge';
        badge.textContent = t('qa.answered');
        row.append(badge);
      }
      if (this.selfRole === 'host') {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'qa-toggle';
        toggle.textContent = item.answered ? t('qa.unmark') : t('qa.mark');
        toggle.addEventListener('click', () => {
          if (this.socket?.connected) this.socket.emit('question:answer', { id: item.id, answered: !item.answered });
        });
        row.append(toggle);
      }
      return row;
    }));
  }

  // Quick poll. A host fills in the question and up to four options; every
  // peer sees live counts and can change a single ballot. Nothing is stored
  // in the browser, and lobby peers never receive the poll event.
  // RP-36: a basic whiteboard. The host draws with the pointer and can clear;
  // everyone joined watches the same board. Points are normalised, so the
  // board looks the same at any window size.
  private boardStrokes: { id: string; color: string; width: number; points: [number, number][] }[] = [];
  private boardImages: { id: string; x: number; y: number; w: number; h: number; data: string }[] = [];
  private boardCache = new Map<string, HTMLImageElement>();
  // RP-38: presenter pointers, keyed by the peer who is sharing a screen.
  private pointers = new Map<string, { x: number; y: number }>();
  // RP-39: notes drawn over a shared screen, keyed by the screen producer.
  private annotations = new Map<string, { id: string; color: string; width: number; points: [number, number][] }[]>();
  private screenTools?: HTMLElement;
  private readonly inkObservers = new WeakMap<HTMLElement, ResizeObserver>();
  private annotDraft: { color: string; width: number; points: [number, number][] } | null = null;
  private annotErase = false;
  // RP-40: breakout groups (a guest sits in at most one).
  private group: { id: string; name: string } | null = null;
  private groups: { id: string; name: string; members: string[] }[] = [];
  private groupInvite: { groupId: string; name: string } | null = null;
  private groupPreview: { groups: { index: number; members: { id: string; name: string }[] }[]; skipped: { id: string; name: string }[] } | null = null;
  private groupTimer: { endsAt: number } | null = null;
  // RP-47: live captions. Off until this speaker agrees; stopping stops the work.
  private captionRecorder: MediaRecorder | null = null;
  private captionOn = false;
  private captionLines: { name: string; text: string; translation?: string; failed?: boolean }[] = [];
  private captionTranslate = false;
  private boardDraft: [number, number][] | null = null;

  private setupBoard(): void {
    const panel = $('#board-panel');
    if (!panel) return;
    const title = $('#board-title');
    if (title) title.textContent = t('board.title');
    const clear = $('#board-clear');
    if (clear) clear.textContent = t('board.clear');
    const imageBtn = $('#board-image-btn');
    if (imageBtn) imageBtn.textContent = t('board.image');
    const pdfBtn = $('#board-pdf');
    if (pdfBtn) pdfBtn.textContent = t('board.pdf');
    const hint = $('#board-hint');
    if (hint) hint.textContent = this.selfRole === 'host' ? t('board.draw') : t('board.watch');
    const canvas = $<HTMLCanvasElement>('#board-canvas');
    const pos = (event: PointerEvent): [number, number] => {
      const box = canvas?.getBoundingClientRect();
      const w = box?.width || 1;
      const h = box?.height || 1;
      return [Math.min(1, Math.max(0, (event.clientX - (box?.left ?? 0)) / w)), Math.min(1, Math.max(0, (event.clientY - (box?.top ?? 0)) / h))];
    };
    canvas?.addEventListener('pointerdown', (event) => {
      if (this.selfRole !== 'host' || !this.socket?.connected) return;
      canvas.setPointerCapture?.(event.pointerId);
      this.boardDraft = [pos(event)];
      this.renderBoard();
    });
    canvas?.addEventListener('pointermove', (event) => {
      if (!this.boardDraft) return;
      this.boardDraft.push(pos(event));
      this.renderBoard();
    });
    const finish = (): void => {
      const points = this.boardDraft;
      this.boardDraft = null;
      if (!points || points.length < 2 || !this.socket?.connected) { this.renderBoard(); return; }
      this.socket.emit('board:draw', { color: '#1f1a17', width: 3, points: points.slice(0, 400) }, () => this.renderBoard());
    };
    canvas?.addEventListener('pointerup', finish);
    canvas?.addEventListener('pointercancel', finish);
    clear?.addEventListener('click', () => this.socket?.emit('board:clear'));
    const input = $<HTMLInputElement>('#board-image-input');
    imageBtn?.addEventListener('click', () => input?.click());
    input?.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file || this.selfRole !== 'host' || !this.socket?.connected) return;
      if (file.type !== 'image/jpeg') { toast(t('board.imageType'), { key: 'board-image', tone: 'warn' }); return; }
      if (file.size > 400 * 1024) { toast(t('board.imageTooBig'), { key: 'board-image', tone: 'warn' }); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const url = String(reader.result ?? '');
        const comma = url.indexOf(',');
        if (comma < 0) return;
        const data = url.slice(comma + 1);
        const probe = new Image();
        probe.onload = () => {
          const ratio = probe.height / Math.max(1, probe.width);
          const w = 0.4;
          const h = Math.min(0.8, w * ratio);
          this.socket?.emit('board:image', { data, x: 0.1, y: 0.1, w, h });
        };
        probe.src = url;
      };
      reader.readAsDataURL(file);
    });
    pdfBtn?.addEventListener('click', () => void this.exportBoardPdf());
    panel.classList.remove('hidden');
    this.renderBoard();
    if (this.socket?.connected) this.socket.emit('board:get');
  }

  // The panels are set up before the socket is connected, so their first
  // request would be dropped. After the join reply we ask again — this is what
  // lets a late joiner see the agenda, the pinned links and the whiteboard.
  private requestPanels(): void {
    const sock = this.socket as unknown as { connected?: boolean; emit?: (event: string, ...args: unknown[]) => void } | undefined;
    if (!sock?.connected || typeof sock.emit !== 'function') return;
    sock.emit('links:get');
    sock.emit('board:get');
    sock.emit('agenda:get');
    sock.emit('annot:get', {}, (res: { producerId?: string | null; strokes?: { id: string; color: string; width: number; points: [number, number][] }[] } | undefined) => {
      if (res?.producerId && res.strokes?.length) { this.annotations.set(res.producerId, res.strokes); this.renderStage(); }
    });
  }

  private syncBoardRole(): void {
    const host = this.selfRole === 'host';
    $('#board-clear')?.classList.toggle('hidden', !host);
    $('#board-image-btn')?.classList.toggle('hidden', !host);
    $('#board-pdf')?.classList.toggle('hidden', !host);
    const hint = $('#board-hint');
    if (hint) hint.textContent = host ? t('board.draw') : t('board.watch');
    const canvas = $<HTMLCanvasElement>('#board-canvas');
    if (canvas?.style) canvas.style.cursor = host ? 'crosshair' : 'default';
  }

  // RP-37: the server builds the PDF from the board that is on screen; the
  // browser only saves the file it gets back.
  private async exportBoardPdf(): Promise<void> {
    if (!this.roomId) return;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomId)}/board.pdf`, { credentials: 'same-origin' });
      if (!res.ok) { toast(t('board.pdfFailed'), { key: 'board-pdf', tone: 'warn' }); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `board-${this.roomId.slice(0, 8)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch { toast(t('board.pdfFailed'), { key: 'board-pdf', tone: 'warn' }); }
  }

  // RP-39: the notes layer over a shared screen. It is a canvas on top of the
  // tile — nothing is written to the shared source. Only the peer who is
  // sharing can draw; the strokes are kept per screen producer, so a new share
  // starts with a blank layer.
  private syncAnnotLayer(el: HTMLElement, picture: HTMLElement, m: TileModel): void {
    const producerId = m.producerId ?? '';
    el.dataset.annotProducer = producerId;
    let layer = el.querySelector<HTMLCanvasElement>('.screen-annot');
    if (!layer) {
      layer = document.createElement('canvas');
      layer.className = 'screen-annot';
      picture.append(layer);
      // New shares and returning gallery tiles start at zero size. Repaint
      // cached strokes once the picture is laid out, also after a rotation.
      const canvas = layer;
      const observer = new ResizeObserver(() => this.paintInk(el, canvas));
      observer.observe(picture);
      this.inkObservers.set(el, observer);
    }
    const mine = m.peerId === this.selfId;
    layer.classList.toggle('drawing', mine);
    if (mine && !this.screenTools) {
      const tools = document.createElement('div');
      tools.className = 'screen-annot-tools';
      const make = (label: string, act: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ghost compact';
        b.dataset.act = act;
        b.dataset.i18nTitle = `annot.${act}`;
        b.setAttribute('aria-label', label);
        b.title = label;
        b.innerHTML = icon(act === 'pen' ? 'edit' : act === 'eraser' ? 'eraser' : 'trash-2', 17);
        return b;
      };
      const pen = make(t('annot.pen'), 'pen');
      const eraser = make(t('annot.eraser'), 'eraser');
      const clear = make(t('annot.clear'), 'clear');
      const syncTools = () => {
        pen.setAttribute('aria-pressed', String(!this.annotErase));
        eraser.setAttribute('aria-pressed', String(this.annotErase));
        pen.classList.toggle('on', !this.annotErase);
        eraser.classList.toggle('on', this.annotErase);
      };
      pen.addEventListener('click', () => { this.annotErase = false; syncTools(); });
      eraser.addEventListener('click', () => { this.annotErase = true; syncTools(); });
      clear.addEventListener('click', () => {
        const id = el.dataset.annotProducer;
        if (id) this.socket?.emit('annot:clear', {});
        this.annotations.delete(id ?? '');
        this.renderStage();
      });
      tools.append(pen, eraser, clear);
      syncTools();
      // A filmstrip thumbnail may be narrower than even the three buttons.
      // Keep one toolbar for the local share, outside every video rectangle.
      this.screenTools = tools;
      $('#video-grid').after(tools);
    }
    if (!layer.dataset.bound) {
      layer.dataset.bound = '1';
      layer.addEventListener('pointerdown', (event) => {
        const id = el.dataset.annotProducer;
        if (!id || !this.socket?.connected) return;
        const rect = layer!.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const point = (): [number, number] => [
          Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
          Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
        ];
        if (this.annotErase) {
          const hit = this.annotHit(id, point(), rect);
          if (hit) { this.socket.emit('annot:erase', { id: hit }); this.renderStage(); }
          return;
        }
        layer!.setPointerCapture(event.pointerId);
        this.annotDraft = { color: '#b4552d', width: 3, points: [point()] };
        this.renderStage();
      });
      layer.addEventListener('pointermove', (event) => {
        if (!this.annotDraft) return;
        const rect = layer!.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const p: [number, number] = [
          Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
          Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
        ];
        const last = this.annotDraft.points[this.annotDraft.points.length - 1];
        if (Math.hypot((p[0] - last[0]) * rect.width, (p[1] - last[1]) * rect.height) < 2) return;
        this.annotDraft.points.push(p);
        this.renderStage();
      });
      const finish = () => {
        const draft = this.annotDraft;
        this.annotDraft = null;
        const id = el.dataset.annotProducer;
        if (!draft || !id) { this.renderStage(); return; }
        if (draft.points.length >= 2) this.socket?.emit('annot:draw', draft);
        else this.renderStage();
      };
      layer.addEventListener('pointerup', finish);
      layer.addEventListener('pointercancel', finish);
    }
    this.paintInk(el, layer);
  }

  private paintInk(el: HTMLElement, layer: HTMLCanvasElement): void {
    const producerId = el.dataset.annotProducer;
    if (!producerId) return;
    const w = layer.clientWidth;
    const h = layer.clientHeight;
    if (!w || !h) return;
    if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
    const ctx = layer.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const strokes = [...(this.annotations.get(producerId) ?? [])];
    if (layer.classList.contains('drawing') && this.annotDraft) strokes.push({ id: 'draft', ...this.annotDraft });
    const scale = Math.max(0.6, w / 700);
    for (const stroke of strokes) {
      if (stroke.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(1, stroke.width * scale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      stroke.points.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x * w, y * h);
        else ctx.lineTo(x * w, y * h);
      });
      ctx.stroke();
    }
  }

  // The stroke under the eraser: the first one with a point close enough.
  private annotHit(producerId: string, point: [number, number], rect: { width: number; height: number }): string | null {
    for (const stroke of [...(this.annotations.get(producerId) ?? [])].reverse()) {
      for (const [x, y] of stroke.points) {
        if (Math.hypot((x - point[0]) * rect.width, (y - point[1]) * rect.height) <= 14) return stroke.id;
      }
    }
    return null;
  }

  // RP-40: breakout groups. The host creates a group and invites a guest; the
  // guest confirms before moving, and can come back at any time. Moving means a
  // fresh SFU room, so media is released and re-opened (mic and camera start
  // off again — nothing turns itself on).
  private setupGroups(): void {
    const title = $('#groups-title');
    if (title) title.textContent = t('group.title');
    const create = $('#group-create');
    if (create) {
      create.textContent = t('group.create');
      create.addEventListener('click', () => {
        if (!this.socket?.connected || this.selfRole !== 'host') return;
        this.socket.emit('groups:create', {}, (ack: any) => {
          if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
          this.groups = ack.groups ?? [];
          this.syncGroupUi();
        });
      });
    }
    const end = $('#group-end');
    if (end) {
      end.textContent = t('group.end');
      end.addEventListener('click', () => {
        if (!this.socket?.connected || this.selfRole !== 'host') return;
        this.socket.emit('groups:end', {}, (ack: any) => {
          if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
          this.groups = [];
          this.syncGroupUi();
        });
      });
    }
    // RP-41: even automatic split with a preview; nothing is sent until Apply.
    const countSelect = $<HTMLSelectElement>('#group-count');
    if (countSelect) {
      for (let n = 2; n <= 8; n++) {
        const opt = document.createElement('option');
        opt.value = String(n);
        opt.textContent = String(n);
        countSelect.append(opt);
      }
      countSelect.value = '2';
    }
    const countLabel = $('#group-count-label');
    if (countLabel) countLabel.textContent = t('group.count');
    const auto = $('#group-auto');
    if (auto) {
      auto.textContent = t('group.auto');
      auto.addEventListener('click', () => {
        if (!this.socket?.connected || this.selfRole !== 'host') return;
        this.socket.emit('groups:auto', { count: Number(countSelect?.value ?? 2) }, (ack: any) => {
          if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
          this.groupPreview = ack.plan ?? null;
          this.syncGroupUi();
        });
      });
    }
    // RP-42: return timer. Only the host can set it; everyone in a group sees
    // the countdown and gets a warning before the end.
    const timerLabel = $('#group-timer-label');
    if (timerLabel) timerLabel.textContent = t('group.timer');
    const timerSet = $('#group-timer-set');
    if (timerSet) {
      timerSet.textContent = t('group.timerSet');
      timerSet.addEventListener('click', () => {
        if (!this.socket?.connected || this.selfRole !== 'host') return;
        const seconds = this.groupTimer ? 0 : Number($<HTMLSelectElement>('#group-timer')?.value ?? 300);
        this.socket.emit('groups:timer', { seconds }, (ack: any) => {
          if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
          this.groupTimer = ack.timer?.endsAt ? { endsAt: ack.timer.endsAt } : null;
          this.syncGroupUi();
          this.updateGroupTimer();
        });
      });
    }
    window.setInterval(() => this.updateGroupTimer(), 1000);
    const leave = $('#group-leave');
    if (leave) {
      leave.textContent = t('group.leave');
      leave.addEventListener('click', () => void this.leaveGroup());
    }
    const accept = $('#group-accept');
    if (accept) {
      accept.textContent = t('group.accept');
      accept.addEventListener('click', () => {
        const invite = this.groupInvite;
        if (!invite || !this.socket?.connected) return;
        this.socket.emit('group:join', { groupId: invite.groupId }, (ack: any) => {
          if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
          this.groupInvite = null;
          this.group = ack.group ?? null;
          this.syncGroupUi();
          void this.applyGroupState(ack);
        });
      });
    }
    const decline = $('#group-decline');
    if (decline) {
      decline.textContent = t('group.decline');
      decline.addEventListener('click', () => {
        this.socket?.emit('group:decline', {});
        this.groupInvite = null;
        this.syncGroupUi();
      });
    }
  }

  private syncGroupUi(): void {
    try {
    const invite = $('#group-invite');
    if (invite) {
      invite.classList.toggle('hidden', !this.groupInvite);
      const text = $('#group-invite-text');
      if (text && this.groupInvite) text.textContent = t('group.inviteText', { name: this.groupInvite.name });
    }
    const bar = $('#group-bar');
    if (bar) {
      bar.classList.toggle('hidden', !this.group);
      const text = $('#group-bar-text');
      if (text && this.group) text.textContent = t('group.in', { name: this.group.name });
    }
    const section = $('#groups-section');
    if (section) section.classList.toggle('hidden', this.selfRole !== 'host');
    const end = $('#group-end');
    if (end) end.classList.toggle('hidden', this.selfRole !== 'host' || !(this.groups ?? []).length);
    const preview = $('#group-preview');
    if (preview) {
      const plan = this.groupPreview;
      preview.classList.toggle('hidden', !plan);
      preview.replaceChildren();
      if (plan) {
        const title = document.createElement('p');
        title.className = 'group-preview-title';
        title.textContent = t('group.preview');
        preview.append(title);
        for (const slot of plan.groups ?? []) {
          const line = document.createElement('p');
          line.className = 'group-preview-line';
          line.textContent = `${slot.index}. ${slot.members.map((m) => m.name).join(', ') || '—'}`;
          preview.append(line);
        }
        if (plan.skipped?.length) {
          const skipped = document.createElement('p');
          skipped.className = 'group-preview-skipped';
          skipped.textContent = `${t('group.skipped')}: ${plan.skipped.map((m) => m.name).join(', ')}`;
          preview.append(skipped);
        }
        const apply = document.createElement('button');
        apply.type = 'button';
        apply.className = 'primary compact';
        apply.textContent = t('group.apply');
        apply.addEventListener('click', () => {
          if (!this.socket?.connected) return;
          const count = plan.groups?.length ?? 0;
          this.socket.emit('groups:apply', { count }, (ack: any) => {
            if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
            this.groups = ack.groups ?? [];
            this.groupPreview = null;
            this.syncGroupUi();
            toast(t('group.applied'), { key: 'group', tone: 'ok' });
          });
        });
        preview.append(apply);
      }
    }
    const list = $('#groups-list');
    if (list && this.selfRole === 'host') {
      list.replaceChildren();
      const guests = [...(this.peers ?? new Map()).values()].filter((p) => p.role === 'guest' && p.canSpeak && p.id !== this.selfId);
      for (const group of this.groups ?? []) {
        const row = document.createElement('div');
        row.className = 'group-row';
        const name = document.createElement('div');
        name.className = 'group-name';
        name.textContent = group.name;
        row.append(name);
        for (const guest of guests) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'ghost compact';
          button.textContent = `${t('group.invite')} ${guest.displayName}`;
          button.addEventListener('click', () => {
            if (!this.socket?.connected) return;
            this.socket.emit('groups:move', { groupId: group.id, peerId: guest.id }, (ack: any) => {
              if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
              toast(t('group.invited', { name: guest.displayName }), { key: 'group', tone: 'ok' });
            });
          });
          row.append(button);
        }
        list.append(row);
      }
    }
    } catch { /* no DOM in headless tests */ }
  }

  private updateGroupTimer(): void {
    const set = $('#group-timer-set');
    if (set) {
      set.textContent = this.groupTimer
        ? `${t('group.timerOff')} ${formatCountdown((this.groupTimer.endsAt - Date.now()) / 1000)}`
        : t('group.timerSet');
    }
    const left = $('#group-timer-left');
    if (left) {
      const show = this.group && this.groupTimer ? formatCountdown((this.groupTimer.endsAt - Date.now()) / 1000) : '';
      left.textContent = show ? t('group.timerLeft', { t: show }) : '';
    }
  }

  private async applyGroupState(ack: any): Promise<void> {
    this.releaseMedia();
    // A different room has a different conversation: do not carry the old log over.
    $<HTMLDivElement>('#chat-log')?.replaceChildren();
    this.chatUnread = 0;
    this.lastChat = { peerId: '', ts: 0 };
    this.routerCaps = ack.routerRtpCapabilities;
    this.selfId = ack.selfId ?? this.selfId;
    this.selfCanSpeak = !!ack.canSpeak;
    this.peers = new Map((ack.peers ?? []).map((p: PeerPublic) => [p.id, p]));
    this.speakerIds = ack.speakers ?? [];
    this.dominantId = ack.dominant ?? null;
    this.render();
    await this.openMedia();
    this.render();
  }

  private async leaveGroup(): Promise<void> {
    if (!this.socket?.connected || !this.group) return;
    this.socket.emit('group:leave', {}, (ack: any) => {
      if (!ack?.ok) { toast(t('group.failed'), { key: 'group', tone: 'warn' }); return; }
      this.group = null;
      this.syncGroupUi();
      void this.applyGroupState(ack);
    });
  }

  // RP-47: live captions. The notice and the explicit "Turn on captions" button
  // are the only way audio starts flowing; "Turn off" stops the recorder and
  // tells the server to stop processing.
  private setupCaptions(): void {
    const title = $('#captions-title');
    if (title) title.textContent = t('captions.title');
    const notice = $('#captions-notice');
    if (notice) notice.textContent = t('captions.notice');
    const language = $('#captions-language');
    if (language) language.textContent = t('captions.language');
    const open = $('#captions-on');
    if (open) {
      open.textContent = t('captions.on');
      open.addEventListener('click', () => void this.startCaptions());
    }
    const close = $('#captions-close');
    if (close) {
      close.textContent = t('captions.close');
      close.addEventListener('click', () => {
        $('#captions-panel').classList.add('hidden');
        $('#captions-btn').focus();
      });
      $('#captions-panel').addEventListener('keydown', event => {
        if (event.key === 'Escape') close.click();
      });
    }
    const off = $('#captions-off');
    if (off) {
      off.textContent = t('captions.off');
      off.addEventListener('click', () => this.stopCaptions());
    }
    // RP-48: an optional English line under the Vietnamese source. The source
    // line stays whatever happens to the translation.
    const translateLabel = $('#captions-translate-label');
    if (translateLabel) translateLabel.textContent = t('captions.translate');
    const translate = $<HTMLSelectElement>('#captions-translate');
    if (translate) {
      const off = translate.querySelector<HTMLOptionElement>('option[value="off"]');
      const en = translate.querySelector<HTMLOptionElement>('option[value="en"]');
      if (off) off.textContent = t('captions.translateOff');
      if (en) en.textContent = t('captions.translateEn');
      translate.value = this.captionTranslate ? 'en' : 'off';
      translate.addEventListener('change', () => {
        this.captionTranslate = translate.value === 'en';
        if (this.socket?.connected) this.socket.emit('caption:translate', { lang: this.captionTranslate ? 'en' : 'off' });
      });
    }
    const toggle = $('#captions-btn');
    if (toggle) {
      toggle.setAttribute('title', t('captions.title'));
      toggle.addEventListener('click', () => {
        if (this.captionOn) { this.stopCaptions(); return; }
        this.togglePanel(null);
        $('#captions-panel').classList.remove('hidden');
        $('#captions-close').focus();
      });
    }
  }

  private async startCaptions(): Promise<void> {
    $('#captions-panel')?.classList.add('hidden');
    if (!this.socket?.connected) return;
    const track = this.micProducer?.track;
    if (!track || track.readyState !== 'live') { toast(t('captions.needMic'), { key: 'captions', tone: 'warn' }); return; }
    this.socket.emit('caption:start', {}, (ack: any) => {
      if (!ack?.ok) { toast(t('captions.disabled'), { key: 'captions', tone: 'warn' }); return; }
      if (this.captionTranslate) this.socket?.emit('caption:translate', { lang: 'en' });
      this.beginCaptionRecording(track);
    });
  }

  private beginCaptionRecording(track: MediaStreamTrack): void {
    try {
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
      const recorder = mime ? new MediaRecorder(new MediaStream([track]), { mimeType: mime }) : new MediaRecorder(new MediaStream([track]));
      recorder.ondataavailable = (event) => {
        if (!event.data.size || !this.socket?.connected) return;
        void event.data.arrayBuffer().then((buffer) => {
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (const constByte of bytes) binary += String.fromCharCode(constByte);
          this.socket?.emit('caption:chunk', { audio: btoa(binary), mime: recorder.mimeType || 'audio/webm' });
        }).catch(() => { /* a failed read simply drops that chunk */ });
      };
      recorder.start(4000);
      this.captionRecorder = recorder;
      this.captionOn = true;
      this.syncCaptionUi();
    } catch {
      this.socket?.emit('caption:stop', {});
      toast(t('captions.disabled'), { key: 'captions', tone: 'warn' });
    }
  }

  private stopCaptions(): void {
    const recorder = this.captionRecorder;
    this.captionRecorder = null;
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* already stopped */ }
    }
    if (this.socket?.connected) this.socket.emit('caption:stop', {});
    this.captionOn = false;
    this.captionLines = [];
    this.syncCaptionUi();
  }

  private syncCaptionUi(): void {
    const bar = $('#captions-bar');
    if (bar) bar.classList.toggle('hidden', !this.captionOn);
    const text = $('#captions-bar-text');
    if (text) text.textContent = this.captionOn ? t('captions.active') : '';
    $('#captions-btn')?.setAttribute('aria-pressed', String(this.captionOn));
    const layer = $('#caption-layer');
    if (layer) {
      layer.classList.toggle('hidden', this.captionLines.length === 0);
      layer.replaceChildren();
      for (const line of this.captionLines) {
        const item = document.createElement('p');
        item.className = 'caption-line';
        const who = document.createElement('strong');
        who.textContent = `${line.name}: `;
        item.append(who, document.createTextNode(line.text));
        if (line.translation) {
          const translated = document.createElement('span');
          translated.className = 'caption-translation';
          translated.textContent = line.translation;
          item.append(translated);
        } else if (line.failed) {
          const note = document.createElement('span');
          note.className = 'caption-failed';
          note.textContent = t('captions.translationFailed');
          item.append(note);
        }
        layer.append(item);
      }
    }
  }

  private renderBoard(): void {
    const canvas = $<HTMLCanvasElement>('#board-canvas');
    if (!canvas || typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fffdf6';
    ctx.fillRect(0, 0, w, h);
    const paint = (stroke: { color: string; width: number; points: [number, number][] }): void => {
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(1, stroke.width * (w / 300));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      stroke.points.forEach(([x, y], index) => {
        const px = x * w;
        const py = y * h;
        if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      ctx.stroke();
    };
    for (const stroke of this.boardStrokes) paint(stroke);
    for (const image of this.boardImages) {
      let el = this.boardCache.get(image.id);
      if (!el) {
        el = new Image();
        el.onload = () => this.renderBoard();
        el.src = `data:image/jpeg;base64,${image.data}`;
        this.boardCache.set(image.id, el);
      }
      if (el.complete && el.naturalWidth) ctx.drawImage(el, image.x * w, image.y * h, image.w * w, image.h * h);
    }
    if (this.boardDraft) paint({ color: '#1f1a17', width: 3, points: this.boardDraft });
  }

  // RP-33: links the host pins. Only joined peers get them; the address is
  // opened by the person's own click (a plain anchor), never fetched for them.
  private pinnedLinks: { id: string; title: string; url: string }[] = [];

  private setupLinks(): void {
    const panel = $('#links-panel');
    if (!panel) return;
    const title = $('#links-title');
    if (title) title.textContent = t('links.title');
    const url = $<HTMLInputElement>('#links-url');
    const label = $<HTMLInputElement>('#links-label');
    if (url) url.placeholder = t('links.url');
    if (label) label.placeholder = t('links.label');
    const add = $('#links-add');
    if (add) add.textContent = t('links.add');
    $('#links-form')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = url?.value.trim() ?? '';
      if (!/^https?:\/\//i.test(value) || !this.socket?.connected) return;
      const next = [...this.pinnedLinks.map(({ id, title, url }) => ({ id, title, url })), { title: label?.value.trim() ?? '', url: value }];
      this.socket.emit('links:set', { links: next }, (res?: { ok?: boolean }) => {
        if (!res?.ok) return;
        if (url) url.value = '';
        if (label) label.value = '';
      });
    });
    panel.classList.remove('hidden');
    this.renderLinks();
    if (this.socket?.connected) this.socket.emit('links:get');
  }

  private syncLinksForm(): void {
    $('#links-form')?.classList.toggle('hidden', this.selfRole !== 'host');
    // The join reply can arrive before the panel exists (and in the unit-test
    // DOM the list is a stub), so a failed render must not break admission.
    try { this.renderLinks(); } catch { /* no list to draw yet */ }
  }

  private renderLinks(): void {
    const list = $('#links-list');
    if (!list || typeof list.replaceChildren !== 'function' || typeof list.append !== 'function') return;
    list.replaceChildren();
    if (!this.pinnedLinks.length) {
      list.textContent = t('links.empty');
      return;
    }
    if (typeof document.createElement !== 'function') return;
    for (const link of this.pinnedLinks) {
      const row = document.createElement('li');
      row.className = 'agenda-item';
      const a = document.createElement('a');
      a.className = 'links-anchor';
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      a.textContent = link.title || link.url;
      a.title = link.url;
      row.append(a);
      if (this.selfRole === 'host') {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ghost compact links-remove';
        remove.textContent = t('links.remove');
        remove.addEventListener('click', () => {
          this.socket?.emit('links:set', { links: this.pinnedLinks.filter((l) => l.id !== link.id).map(({ id, title, url }) => ({ id, title, url })) });
        });
        row.append(remove);
      }
      list.append(row);
    }
  }

  // RP-31: agenda panel. The host edits; everyone sees the list and the item
  // that is running now, worked out from the meeting's own elapsed time.
  private agendaItems: { id: string; title: string; presenter: string; minutes: number }[] = [];
  private agendaBase = 0;

  private setupAgenda(): void {
    const panel = $('#agenda-panel');
    if (!panel) return;
    const title = $('#agenda-title');
    if (title) title.textContent = t('agenda.title');
    const itemTitle = $<HTMLInputElement>('#agenda-item-title');
    const presenter = $<HTMLInputElement>('#agenda-presenter');
    const minutes = $<HTMLInputElement>('#agenda-minutes');
    if (itemTitle) itemTitle.placeholder = t('agenda.item');
    if (presenter) presenter.placeholder = t('agenda.presenter');
    if (minutes) minutes.title = t('agenda.minutes');
    const add = $('#agenda-add');
    if (add) add.textContent = t('agenda.add');
    const clear = $('#agenda-clear');
    if (clear) clear.textContent = t('agenda.clear');
    const host = this.selfRole === 'host';
    const form = $('#agenda-form');
    if (form) form.classList.toggle('hidden', !host);
    if (clear) clear.classList.toggle('hidden', !host);
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = itemTitle?.value.trim() ?? '';
      const who = presenter?.value.trim() ?? '';
      const mins = Number(minutes?.value ?? 0);
      if (!text || !Number.isInteger(mins) || mins < 1 || mins > 600 || !this.socket?.connected) return;
      const next = [...this.agendaItems.map(({ id, title, presenter, minutes }) => ({ id, title, presenter, minutes })),
        { title: text, presenter: who, minutes: mins }];
      this.socket.emit('agenda:set', { items: next }, (res?: { ok?: boolean }) => {
        if (!res?.ok) return;
        if (itemTitle) itemTitle.value = '';
        if (presenter) presenter.value = '';
      });
    });
    clear?.addEventListener('click', () => this.socket?.emit('agenda:set', { items: [] }));
    window.setInterval(() => { if (!panel.classList.contains('hidden') && this.agendaItems.length) this.renderAgenda(); }, 1000);
    panel.classList.remove('hidden');
    this.renderAgenda();
    if (this.socket?.connected) this.socket.emit('agenda:get');
  }

  private applyAgenda(data: { items: { id: string; title: string; presenter: string; minutes: number }[]; elapsedMs: number }): void {
    this.agendaItems = data.items;
    this.agendaBase = Date.now() - Math.max(0, data.elapsedMs);
    this.renderAgenda();
  }

  private renderAgenda(): void {
    const list = $('#agenda-list');
    if (!list) return;
    const elapsed = Math.max(0, Date.now() - this.agendaBase);
    let start = 0;
    let current = -1;
    this.agendaItems.forEach((item, index) => {
      const end = start + item.minutes * 60_000;
      if (current === -1 && elapsed < end) current = index;
      start = end;
    });
    list.replaceChildren();
    if (!this.agendaItems.length) {
      const empty = document.createElement('li');
      empty.className = 'agenda-empty';
      empty.textContent = t('agenda.empty');
      list.append(empty);
      return;
    }
    this.agendaItems.forEach((item, index) => {
      const row = document.createElement('li');
      row.className = index === current ? 'agenda-item agenda-current' : 'agenda-item';
      const label = document.createElement('span');
      label.className = 'agenda-label';
      label.textContent = `${item.title}${item.presenter ? ' — ' + item.presenter : ''} (${item.minutes}′)`;
      row.append(label);
      if (index === current) {
        const now = document.createElement('span');
        now.className = 'agenda-now';
        now.textContent = t('agenda.now');
        row.append(now);
      }
      list.append(row);
    });
  }

  private setupPoll(): void {
    const panel = $('#poll-panel');
    const form = $<HTMLFormElement>('#poll-form');
    if (!panel || !form) return;
    const title = $('#poll-title');
    if (title) title.textContent = t('poll.title');
    const question = $<HTMLInputElement>('#poll-question');
    if (question) question.placeholder = t('poll.question');
    for (let n = 1; n <= 4; n++) {
      const box = $<HTMLInputElement>(`#poll-opt-${n}`);
      if (box) box.placeholder = t('poll.option');
    }
    const open = $('#poll-open');
    if (open) open.textContent = t('poll.open');
    if (this.selfRole === 'host') form.classList.remove('hidden');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = question?.value.trim() ?? '';
      const options: string[] = [];
      for (let n = 1; n <= 4; n++) {
        const value = $<HTMLInputElement>(`#poll-opt-${n}`)?.value.trim() ?? '';
        if (value) options.push(value);
      }
      if (!text || options.length < 2 || !this.socket?.connected) return;
      this.socket.emit('poll:open', { question: text, options });
      if (question) question.value = '';
      for (let n = 1; n <= 4; n++) { const box = $<HTMLInputElement>(`#poll-opt-${n}`); if (box) box.value = ''; }
    });
    panel.classList.remove('hidden');
    this.renderPoll(null, null);
  }

  // The host form is only shown once the join reply has told us the role: at
  // setup() time selfRole is still unset, so the form starts hidden.
  // Same as the poll form: the role is known only after the join reply.
  private syncAgendaForm(): void {
    const host = this.selfRole === 'host';
    $('#agenda-form')?.classList.toggle('hidden', !host);
    $('#agenda-clear')?.classList.toggle('hidden', !host);
  }

  private syncPollForm(): void {
    const form = $('#poll-form');
    if (form) form.classList.toggle('hidden', this.selfRole !== 'host' || document.querySelectorAll('.poll-close').length > 0);
  }

  private renderPoll(poll: PollView | null, mine: string | null): void {
    const body = $('#poll-body');
    const form = $('#poll-form');
    if (!body) return;
    if (form) form.classList.toggle('hidden', !(this.selfRole === 'host' && !poll?.open));
    const indicator = document.getElementById('poll-active');
    if (indicator) {
      if (indicator.hidden && poll?.open) $<HTMLDetailsElement>('#tool-poll').open = true;
      indicator.hidden = !poll?.open;
      if (poll?.open) $('#toggle-tools').setAttribute('aria-describedby', 'poll-active');
      else $('#toggle-tools').removeAttribute('aria-describedby');
    }
    if (!poll) { body.textContent = t('poll.none'); return; }
    const list = document.createElement('ul');
    list.className = 'poll-options';
    const head = document.createElement('p');
    head.className = 'poll-question';
    head.textContent = poll.question;
    body.replaceChildren(head, list);
    for (const option of poll.options) {
      const row = document.createElement('li');
      row.className = option.id === mine ? 'poll-option mine' : 'poll-option';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'poll-vote';
      button.dataset.id = option.id;
      button.disabled = !poll.open;
      button.textContent = `${option.text} · ${option.votes}`;
      button.addEventListener('click', () => {
        if (this.socket?.connected) this.socket.emit('poll:vote', { optionId: option.id });
      });
      row.append(button);
      list.append(row);
    }
    if (this.selfRole === 'host' && poll.open) {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'poll-close';
      close.textContent = t('poll.close');
      close.addEventListener('click', () => { if (this.socket?.connected) this.socket.emit('poll:close'); });
      body.append(close);
    }
    if (!poll.open) {
      const done = document.createElement('p');
      done.className = 'poll-done';
      done.textContent = t('poll.closed');
      body.append(done);
    }
  }

  private async toggleMic(): Promise<void> {
    if (this.mediaBusy || !this.sendTransport || !this.selfCanSpeak || this.rest.paused) return;
    const epoch = this.speakEpoch;
    this.mediaBusy = true;
    try {
      if (!this.micProducer) {
        // No microphone yet (denied or missing at join): ask again.
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(this.audioOptions, navigator.mediaDevices.getSupportedConstraints(), this.micDeviceId || undefined) });
        await this.publishDevice(stream.getAudioTracks()[0], epoch);
      } else if (this.micMuted) {
        await this.micProducer.resume();
        if (epoch !== this.speakEpoch) return;
        this.socket.emit('resumeProducer', { producerId: this.micProducer.id });
        this.micMuted = false;
        void this.syncAsr();
      } else {
        this.asrSyncEpoch++;
        if (this.asr.isRunning) await this.asr.stop(true);
        if (epoch !== this.speakEpoch || !this.micProducer) return;
        await this.micProducer.pause();
        if (epoch !== this.speakEpoch) return;
        this.socket.emit('pauseProducer', { producerId: this.micProducer.id });
        this.micMuted = true;
      }
    } catch {
      if (epoch === this.speakEpoch) toast(t('toast.media'), { key: 'media', tone: 'warn' });
    } finally {
      if (epoch === this.speakEpoch) this.mediaBusy = false;
      this.render();
    }
  }

  // Only shown when the browser reports more than one microphone; labels are
  // blank until permission is granted, so unnamed inputs get a number.
  private async fillMicSelect(): Promise<void> {
    const select = $<HTMLSelectElement>('#mic-select');
    if (!select) return;
    if (!this.micProducer || !navigator.mediaDevices?.enumerateDevices) { select.classList.add('hidden'); return; }
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput');
      if (devices.length < 2) { select.replaceChildren(); select.classList.add('hidden'); return; }
      select.replaceChildren(...devices.map((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || t('mic.device', { n: String(index + 1) });
        option.selected = device.deviceId === this.micDeviceId;
        return option;
      }));
      select.classList.remove('hidden');
    } catch { select.classList.add('hidden'); }
  }

  // Only the options this browser reports are shown. Ticking one stores the
  // choice and, if a microphone is already live and unmuted, republishes it
  // with the new constraints; it never turns a microphone on.
  private setupAudioOptions(): void {
    const panel = $('#audio-options');
    if (!panel || !navigator.mediaDevices?.getSupportedConstraints) return;
    const supported = supportedAudioOptions(navigator.mediaDevices.getSupportedConstraints());
    if (!supported.length) { panel.classList.add('hidden'); return; }
    const summary = panel.querySelector('summary');
    if (summary) summary.textContent = t('audio.title');
    const inputs: Array<[string, AudioOptionKey, string]> = [['#opt-echo', 'echoCancellation', 'audio.echo'], ['#opt-noise', 'noiseSuppression', 'audio.noise'], ['#opt-gain', 'autoGainControl', 'audio.gain']];
    for (const [selector, key, labelKey] of inputs) {
      const input = $<HTMLInputElement>(selector);
      const label = input?.parentElement;
      if (!input || !label) continue;
      const caption = label.querySelector('span');
      if (caption) caption.textContent = t(labelKey);
      const offered = supported.includes(key);
      label.classList.toggle('hidden', !offered);
      input.checked = this.audioOptions[key];
      input.addEventListener('change', () => {
        this.audioOptions = { ...this.audioOptions, [key]: input.checked };
        localStorage.setItem(AUDIO_OPTION_KEY, JSON.stringify(this.audioOptions));
        void this.applyAudioOptions();
      });
    }
    panel.classList.remove('hidden');
  }

  // Re-open the live microphone with the chosen processing. A missing or
  // muted microphone is left alone: nothing here can switch a mic on.
  private async applyAudioOptions(): Promise<void> {
    if (!this.micProducer || this.micMuted) return;
    await this.switchMic(this.micDeviceId);
  }

  // Output selection only exists where the browser can actually route audio
  // (HTMLMediaElement.setSinkId). It changes playback alone: microphones,
  // cameras and the recording mix are untouched, and browsers without it keep
  // playing through the default output with no picker shown.
  private async fillSpeakerSelect(): Promise<void> {
    const select = $<HTMLSelectElement>('#speaker-select');
    const audio = $<HTMLAudioElement>('#remote-audio');
    if (!select) return;
    if (!audio || typeof audio.setSinkId !== 'function' || !navigator.mediaDevices?.enumerateDevices) { select.classList.add('hidden'); return; }
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audiooutput');
      if (devices.length < 2) { select.replaceChildren(); select.classList.add('hidden'); return; }
      select.replaceChildren(...devices.map((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || t('speaker.device', { n: String(index + 1) });
        option.selected = device.deviceId === this.speakerId;
        return option;
      }));
      select.classList.remove('hidden');
    } catch { select.classList.add('hidden'); }
  }

  // Iterate live: a voice may join while either a switch or a rollback awaits setSinkId.
  private *speakerPlayers(primary: HTMLAudioElement) {
    yield primary;
    for (const audio of this.outputs.values()) if (audio !== primary) yield audio;
  }

  private async setSpeaker(deviceId: string): Promise<void> {
    const primary = $<HTMLAudioElement>('#remote-audio');
    if (!primary || typeof primary.setSinkId !== 'function') return;
    if (this.switchingSpeaker) { this.pendingSpeaker = deviceId; return; }
    this.switchingSpeaker = true;
    if (deviceId !== this.speakerId) {
      for (const audio of this.outputs.values()) audio.pause();
    }
    try {
      for (const audio of this.speakerPlayers(primary)) {
        if (audio.sinkId !== deviceId) await audio.setSinkId(deviceId);
      }
      this.speakerId = deviceId;
      // An earlier refresh may have restored the old selection while this switch waited.
      const select = $<HTMLSelectElement>('#speaker-select');
      if (select && deviceId) select.value = deviceId;
    } catch {
      // Restore the old output on partial failure. Never start a new voice
      // on the default speaker when the selected device cannot be used.
      for (const audio of this.speakerPlayers(primary)) {
        if (audio.sinkId === this.speakerId) continue;
        audio.pause();
        try { await audio.setSinkId(this.speakerId); } catch { /* keep this output silent */ }
      }
      void this.fillSpeakerSelect();
      toast(t('speaker.failed'), { key: 'media', tone: 'warn' });
    } finally {
      this.switchingSpeaker = false;
      const next = this.pendingSpeaker;
      this.pendingSpeaker = undefined;
      if (next !== undefined) void this.setSpeaker(next);
    }
    this.playRemoteAudio();
  }

  // The camera picker only exists while a webcam is live, so choosing an input
  // can never switch a camera on. Screen share has its own producer and is
  // left untouched here.
  private async fillCamSelect(): Promise<void> {
    const select = $<HTMLSelectElement>('#cam-select');
    if (!select) return;
    if (!this.webcamProducer || this.camOff || !navigator.mediaDevices?.enumerateDevices) { select.classList.add('hidden'); return; }
    try {
      const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'videoinput');
      if (devices.length < 2) { select.replaceChildren(); select.classList.add('hidden'); return; }
      select.replaceChildren(...devices.map((device, index) => {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.textContent = device.label || t('cam.device', { n: String(index + 1) });
        option.selected = device.deviceId === this.camDeviceId;
        return option;
      }));
      select.classList.remove('hidden');
    } catch { select.classList.add('hidden'); }
  }

  // Swap the live webcam: publish the new one first, then close the old. A
  // camera that is off stays off; an active screen share is not touched.
  private async switchCam(deviceId: string): Promise<void> {
    if (this.mediaBusy || !this.sendTransport || !this.selfCanSpeak || this.rest.paused) return;
    if (!this.webcamProducer || this.camOff) return;
    const epoch = this.speakEpoch;
    this.mediaBusy = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { ...cameraConstraints(), deviceId: { exact: deviceId } } });
      if (epoch !== this.speakEpoch || !this.webcamProducer || this.camOff) { stream.getTracks().forEach((track) => track.stop()); return; }
      const previous = this.webcamProducer;
      await this.publishDevice(stream.getVideoTracks()[0], epoch);
      if (this.webcamProducer === previous || !this.webcamProducer) { stream.getTracks().forEach((track) => track.stop()); return; }
      previous.close();
      if (this.socket.connected) this.socket.emit('closeProducer', { producerId: previous.id });
      this.camDeviceId = deviceId;
    } catch {
      if (epoch === this.speakEpoch) toast(t('cam.switch'), { key: 'media', tone: 'warn' });
    } finally {
      if (epoch === this.speakEpoch) this.mediaBusy = false;
      this.render();
    }
  }

  // Replace the live microphone: the new source is published first, then the
  // old producer is closed so the far side never hears both.
  private async switchMic(deviceId: string): Promise<void> {
    if (this.mediaBusy || !this.sendTransport || !this.selfCanSpeak || this.rest.paused || !this.micProducer) return;
    const epoch = this.speakEpoch;
    this.mediaBusy = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(this.audioOptions, navigator.mediaDevices.getSupportedConstraints(), deviceId) });
      if (epoch !== this.speakEpoch || !this.micProducer) { stream.getTracks().forEach((track) => track.stop()); return; }
      const previous = this.micProducer;
      const wasMuted = this.micMuted;
      await this.publishDevice(stream.getAudioTracks()[0], epoch);
      if (this.micProducer === previous || !this.micProducer) { stream.getTracks().forEach((track) => track.stop()); return; }
      if (wasMuted) {
        await this.micProducer.pause();
        this.micMuted = true;
        this.socket.emit('pauseProducer', { producerId: this.micProducer.id });
      }
      previous.close();
      if (this.socket.connected) this.socket.emit('closeProducer', { producerId: previous.id });
      this.micDeviceId = deviceId;
    } catch {
      if (epoch === this.speakEpoch) toast(t('mic.switch'), { key: 'media', tone: 'warn' });
    } finally {
      if (epoch === this.speakEpoch) this.mediaBusy = false;
      this.render();
    }
  }

  private async toggleCam(): Promise<void> {
    if (this.mediaBusy || !this.sendTransport || !this.selfCanSpeak || this.rest.paused) return;
    const epoch = this.speakEpoch;
    this.mediaBusy = true;
    try {
      if (!this.webcamProducer) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: cameraConstraints(),
        });
        await this.publishDevice(stream.getVideoTracks()[0], epoch);
      } else {
        const producer = this.webcamProducer;
        this.webcamProducer = null;
        producer.close();
        this.socket.emit('closeProducer', { producerId: producer.id });
        this.localStream?.getVideoTracks().forEach((x) => {
          x.stop();
          this.localStream?.removeTrack(x);
        });
        this.camOff = true;
        $('#cam-select')?.classList.add('hidden');
      }
    } catch {
      if (epoch === this.speakEpoch) toast(t('toast.media'), { key: 'media', tone: 'warn' });
    } finally {
      if (epoch === this.speakEpoch) this.mediaBusy = false;
      this.render();
    }
  }

  private async toggleShare(): Promise<void> {
    if (!this.sendTransport || this.rest.paused || !this.selfCanSpeak) return;
    if (this.screen.busy) return this.screen.stop();
    const socket = this.socket;
    if (this.selfRole === 'guest') {
      const self = this.peers.get(this.selfId);
      if (!self?.shareId) {
        dismissToast('share');
        socket.emit('request-share');
        return;
      }
      if (!self.shareApproved) {
        socket.emit('stop-share', { shareId: self.shareId });
        return;
      }
    } else this.screen.allow(null);

    const started = this.screen.start(
      async () => (await navigator.mediaDevices.getDisplayMedia({ video: true })).getVideoTracks()[0],
      (track, shareId) => {
        setTrackContentHint(track, 'detail');
        return this.sendTransport.produce({
          track,
          encodings: [{ maxBitrate: 3_000_000 }],
          codecOptions: { videoGoogleStartBitrate: 1000 },
          ...this.protectedOptions('screen'),
          appData: { mediaType: 'screen', shareId },
        });
      },
      (shareId, producerId) => {
        if (socket !== this.socket || !socket.connected) return;
        if (shareId) socket.emit('stop-share', { shareId });
        else if (producerId) socket.emit('closeProducer', { producerId });
        this.render();
      },
    );
    this.renderControls();
    await started;
    this.render();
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

  private hasGuests(): boolean {
    for (const peer of this.peers.values()) if (peer.role === 'guest') return true;
    return false;
  }

  private announcing = false;

  private async toggleRecording(confirmed = false): Promise<void> {
    if (this.protectedMedia) return;
    if (this.recStatus === 'recording') await this.stopRecording();
    else if (!this.announcing && !this.recRun && !this.unsaved && !this.rest.paused && this.socket.connected) {
      if (!this.recordGuard.canStart()) return this.recordGuard.check();
      if (!confirmed) return $<HTMLDialogElement>('#record-consent').showModal();
      const socket = this.socket, epoch = this.epoch;
      this.announcing = true;
      try {
        // Never begin capture without an acknowledged room-wide notice.
        const ack = await socket.timeout(8000).emitWithAck('recording:set', { active: true });
        if (epoch !== this.epoch || !socket.connected || this.rest.paused) return;
        if (!ack?.ok) throw new Error('notice rejected');
        if (!this.recordGuard.start(this.hasGuests())) return;
        await this.startRecording();
      } catch {
        if (epoch === this.epoch) this.setRecStatus('failed');
      } finally {
        this.announcing = false;
        if (!this.recRun && socket.connected) socket.emit('recording:set', { active: false });
      }
    }
  }

  private async startRecording(): Promise<void> {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas 2d');
      this.recCanvas = canvas;

      // The SFU changes audio tracks as people take turns speaking. Keep the
      // destination stable for MediaRecorder; disconnect retired sources.
      const ac=this.recAudioCtx=new AudioContext();
      const mix=ac.createMediaStreamDestination();
      // Without a connected input Chromium can wait forever for the first
      // audio sample, producing an empty WebM in a silent classroom.
      const silence=ac.createConstantSource();
      silence.offset.value=0;
      silence.connect(mix);
      silence.start();
      const sources=new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
      const mixAudio=()=>{
        const wanted=new Set([...(this.localStream?.getAudioTracks()??[]),...this.remoteAudioStream.getAudioTracks()]);
        for (const [track,source] of sources) if (!wanted.has(track)) {source.disconnect();sources.delete(track);}
        for (const track of wanted) if (!sources.has(track) && track.readyState==='live') {
          const source=ac.createMediaStreamSource(new MediaStream([track]));
          source.connect(mix); sources.set(track,source);
        }
      };

      // Composite: draw every live video tile into a grid, reusing visible stage decoders when available.
      const draw = (): void => {
        if (!ctx || !this.recCanvas) return;
        ctx.fillStyle = '#0f1117';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        mixAudio();
        const tracks: MediaStreamTrack[] = [];
        const lt = this.localStream?.getVideoTracks()[0];
        if (lt && lt.readyState==='live') tracks.push(lt);
        if (this.screen.producer?.track && this.screen.producer.track.readyState === 'live') {
          tracks.push(this.screen.producer.track);
        }
        for (const v of this.remoteVideos.values()) {
          if (!v.paused && v.track.readyState === 'live') tracks.push(v.track);
        }
        const stageVideos = new Map<string, HTMLVideoElement>();
        for (const tile of this.tiles.values()) {
          const trackId = tile.dataset.track;
          if (!trackId || tile.hidden) continue;
          const v = tile.querySelector('video');
          if (v && !v.paused && v.videoWidth > 0) stageVideos.set(trackId, v);
        }
        for (const [key, video] of this.recVideos) if (stageVideos.has(key) || !tracks.some(track=>track.id===key)) {
          video.srcObject=null; this.recVideos.delete(key);
        }
        const cols = Math.ceil(Math.sqrt(Math.max(tracks.length, 1)));
        const cellW = canvas.width / cols;
        const cellH = canvas.height / cols;
        tracks.forEach((track, i) => {
          const el = stageVideos.get(track.id) ?? this.videoElFor(track);
          if (el && el.videoWidth > 0) {
            const x = (i % cols) * cellW;
            const y = Math.floor(i / cols) * cellH;
            const scale=Math.min(cellW/el.videoWidth,cellH/el.videoHeight);
            const w=el.videoWidth*scale, h=el.videoHeight*scale;
            ctx.drawImage(el,x+(cellW-w)/2,y+(cellH-h)/2,w,h);
          }
        });
      };

      this.recInterval = window.setInterval(draw, 1000 / 15);
      draw();

      const stream = canvas.captureStream(15);
      stream.addTrack(mix.stream.getAudioTracks()[0]);
      this.recParts.reset();
      this.recRun={section:crypto.randomUUID(),roomId:this.hostRoomId,active:true,pending:0,failed:false,part:0,stream,
        name:new Date().toISOString().slice(0,19).replace(/[:T]/g,'-'),
        room:this.roomName||'Recording'};
      this.recSection=this.recRun.section;
      this.syncVideoConsumers();
      this.beginPart();
      this.setRecStatus('recording');
    } catch {
      this.clearRecording();
      this.recRun=undefined;
      this.setRecStatus('failed');
    }
  }

  // Each part needs its own WebM header; individual dataavailable blobs are
  // not playable files. Start a new recorder on the same stream at rotation.
  private beginPart(): void {
    const run=this.recRun!;
    const startedAt = Date.now();
    const day = partDay(new Date(startedAt));
    const part=++run.part;
    const name=`recording-${run.name}-${String(part).padStart(4,'0')}.webm`;
    const mime=['video/webm;codecs=vp8,opus','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
    if (!mime) throw new Error('WebM unavailable');
    const rec=new MediaRecorder(run.stream,{mimeType:mime,videoBitsPerSecond:1200000});
    const chunks:Blob[]=[];
    const started=performance.now();
    const partMs=import.meta.env.DEV ? Number(import.meta.env.VITE_REVIEW_PART_MS)||120000 : 120000;
    let size=0;
    rec.ondataavailable=e=>{
      if (e.data.size) {chunks.push(e.data);size+=e.data.size;}
      if (rec.state==='recording' && (size>=12*1024*1024 || performance.now()-started>=partMs)) rec.stop();
    };
    rec.onerror=()=>{run.failed=true;run.active=false;};
    rec.onstop=async()=>{
      const durationMs = Math.round(performance.now()-started);
      this.recorder=null;
      if (run.active) this.recordGuard.check(); // Never roll over past a missed deadline.
      if (!size || run.pending) { run.active=false;run.failed=true; }
      if (run.active) {
        try {this.beginPart();} catch {run.active=false;run.failed=true;}
      }
      if (!run.active) {this.clearRecording();this.setRecStatus('saving');}
      if (size) {
        run.pending++;
        const blob=new Blob(chunks,{type:'video/webm'});
        chunks.length=0;
        const controller=new AbortController();
        const timer=window.setTimeout(()=>controller.abort(),60000);
        const upload={url:`/api/recordings?room=${encodeURIComponent(run.room)}&filename=${name}&day=${day}`,
          meta:JSON.stringify({roomId:run.roomId,section:run.section,part,startedAt,durationMs})};
        this.recParts.start(part,name,size);
        this.recParts.keep(part,blob,upload);
        this.renderPartStatus();
        try {
          const resp=await fetch(upload.url,{
            method:'POST',credentials:'same-origin',headers:{'X-OpenRoom':'1','X-OpenRoom-Part':upload.meta},
            body:blob,signal:controller.signal});
          // A refusal is definite; anything else without a usable answer is unclear.
          if (!resp.ok) { this.recParts.reject(part); throw new Error('rejected'); }
          const result=await resp.json();
          if (!result.ok || result.size!==size) throw new Error('unconfirmed');
          this.recParts.confirm(part,result.size);
        } catch {
          this.recParts.unclear(part);
          run.failed=true;run.active=false;
          this.offerFile(blob,name,part);
          void this.keepLocally(part,blob,upload,run.section);
          if (this.recorder) void this.stopRecording();
        } finally {window.clearTimeout(timer);run.pending--;this.renderPartStatus();}
      }
      if (!run.active && !run.pending && !this.recorder) {
        this.clearRecording();this.recRun=undefined;
        this.setRecStatus(run.failed?'failed':'saved');
        if (run.failed) toast(t('record.failed'),{tone:'error',sticky:true,key:'rec-fail'});
        else toast(t('record.saved'),{tone:'ok',key:'rec-ok'});
      }
    };
    rec.start(1000);
    this.recorder=rec;
  }

  private offerFile(blob:Blob,name:string,part?:number):void {
    this.unsaved={blob,name};
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
    a.textContent=t('record.local')+' · '+name;
    a.onclick=()=>{
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);a.remove();
      if (!$('#local-parts').childElementCount) this.unsaved=undefined;
    };
    if (part !== undefined) this.partLinks.set(part,a);
    $('#local-parts').appendChild(a);
  }

  // Manual resend of one part still in this tab. Nothing is sent unless the
  // user asks, and the same request is repeated so the server can match it.
  private async resendPart(part:number):Promise<void> {
    const kept=this.recParts.kept(part);
    if (!kept || !this.recParts.retry(part)) return;
    this.renderPartStatus();
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),60000);
    try {
      const resp=await fetch(kept.upload.url,{method:'POST',credentials:'same-origin',
        headers:{'X-OpenRoom':'1','X-OpenRoom-Part':kept.upload.meta},
        body:kept.blob,signal:controller.signal});
      if (!resp.ok) { this.recParts.reject(part); return; }
      const result=await resp.json();
      if (!result.ok || result.size!==kept.blob.size) { this.recParts.unclear(part); return; }
      this.recParts.confirm(part,result.size);
      const link=this.partLinks.get(part);
      if (link) { URL.revokeObjectURL(link.href); link.remove(); this.partLinks.delete(part); }
      if (!$('#local-parts').childElementCount) this.unsaved=undefined;
      toast(t('rec.part.resent'),{tone:'ok',key:'rec-part-resent'});
    } catch {
      this.recParts.unclear(part);
    } finally {
      window.clearTimeout(timer);
      this.renderPartStatus();
    }
  }

  private clearRecording():void {
    this.recordGuard.clear();
    if (this.recCanvas && this.socket.connected) this.socket.emit('recording:set', { active: false });
    if(this.recInterval) window.clearInterval(this.recInterval);
    this.recInterval=null;this.recCanvas=null;
    this.recVideos.forEach(v=>v.srcObject=null);this.recVideos.clear();
    this.recRun?.stream.getTracks().forEach(track=>track.stop());
    if(this.recAudioCtx) void this.recAudioCtx.close().catch(()=>{});
    this.recAudioCtx=null;
    if (!this.rest.paused && this.socket?.connected) this.syncVideoConsumers();
  }

  private async stopRecording():Promise<void> {
    if (!this.recRun) return;
    this.recRun.active=false;
    this.setRecStatus('saving');
    if (this.recorder?.state==='recording') this.recorder.stop();
    this.clearRecording();
  }

  private leave(): void {
    closeInviteQR();
    this.protection = undefined;
    this.protectionBusy = false;
    dismissToast('protection');
    this.entry = undefined;
    this.entryBusy = false;
    this.cancelWait?.();
    this.requests.clear();
    this.renderWaiting();
    clearTimeout(this.inviteTimer);
    this.ticket=undefined; this.joining=false;
    clearTimeout(this.retry); this.retry=undefined; this.retryCount=0;
    try { sessionStorage.removeItem('openroom:guest'); } catch { /* storage blocked */ }
    this.socket?.removeAllListeners(); this.socket?.close();
    this.releaseMedia(); this.rest.update(undefined,false);
    this.motion.drop($('#video-grid'));
    this.motion.drop($('#break-view'));
    this.recordGuard.leave();
    this.protectedMedia?.close();
    this.protectedMedia = undefined;
    $<HTMLDialogElement>('#compare-dialog').close();
    $<HTMLDialogElement>('#conn-dialog').close();
    $('#compare-code').textContent = '';
    this.rosterQuery='';this.rosterExpanded=false;
    $<HTMLInputElement>('#people-search').value='';
    $<HTMLInputElement>('#chat-input').value='';
    this.peers = new Map();
    this.selfCanSpeak = false;
    this.selfHandRaised = false;
    this.speakerIds = [];
    this.dominantId = null;
    this.receiveMode = 'all';
    this.quality?.stop();
    this.pinnedKey = this.autoMainKey = null;
    this.layerByConsumer.clear();
    for (const el of this.tiles.values()) this.dropTile(el);
    this.tiles.clear();
    this.resetRoster();
    $<HTMLDivElement>('#chat-log').replaceChildren();
    this.chatUnread = 0;
    this.lastChat = { peerId: '', ts: 0 };
    this.asrSyncEpoch++;
    this.asr.dispose();
    this.captionTranslator?.dispose();
    this.asrEnabled = false;
    this.asrStatusCode = '';
    this.captionsAllowed = false;
    this.summaryGatewayReady = false;
    this.captionState = { entries: [], partials: new Map() };
    this.liveSummaryAbort?.abort();
    this.liveSummaryAbort = null;
    this.liveSummaryText = '';
    const asrToggle = document.getElementById('asr-toggle') as HTMLInputElement | null;
    if (asrToggle) asrToggle.checked = false;
    const translateSel = document.getElementById('asr-translate-lang') as HTMLSelectElement | null;
    if (translateSel) translateSel.value = 'off';
    $<HTMLDialogElement>('#live-notes-dialog').close();
    this.renderCaptions();
    clearToasts();
    this.togglePanel(null);
    this.showJoinScreen();
  }

  private sendChat(): void {
    const input = $<HTMLInputElement>('#chat-input');
    const text = input.value.trim();
    if (!text) return;
    if (!this.socket.connected) return;
    this.socket.emit('chat', { text });
    input.value = '';
  }

  private setAsrStatus(code: string): void {
    this.asrStatusCode = code || 'idle';
    let text: string;
    if (code === 'idle' || !code) text = t('captions.status.idle');
    else if (code === 'loading-engine') text = t('captions.status.loadingEngine');
    else if (code === 'listening') text = t('captions.status.listening');
    else if (code === 'missing-assets') text = t('captions.status.missingAssets');
    else if (code === 'missing-pack') text = t('captions.status.missingPack');
    else if (code.startsWith('downloading:')) text = t('captions.status.downloading', { lang: code.slice(12) });
    else if (code.startsWith('loading:')) text = t('captions.status.loading', { lang: code.slice(8) });
    else if (code.startsWith('error:')) text = t('captions.status.error', { msg: code.slice(6) });
    else text = code;
    const statusEl = document.getElementById('asr-status');
    if (statusEl) statusEl.textContent = text;
  }

  // Starts/stops TinyASR strictly from the existing live mic track. Never calls getUserMedia().
  private async syncAsr(): Promise<void> {
    const ticket = ++this.asrSyncEpoch;
    const canRun = this.asrEnabled && this.captionsAllowed && !this.protectedMedia &&
      !this.rest.paused && this.selfCanSpeak && !!this.micProducer && !this.micMuted;
    const track = this.localStream?.getAudioTracks().find((tr) => tr.readyState === 'live');
    if (!canRun || !track) {
      await this.asr.stop(false);
      return;
    }
    try {
      await this.asr.start(track, this.asrLang, this.roomName);
    } catch (err) {
      if (ticket !== this.asrSyncEpoch) return;
      this.asrEnabled = false;
      const toggle = document.getElementById('asr-toggle') as HTMLInputElement | null;
      if (toggle) toggle.checked = false;
      const message = err instanceof Error ? err.message : String(err);
      this.setAsrStatus(message === 'missing-assets' || message === 'missing-pack' ? message : `error:${message}`);
    }
  }

  private renderCaptions(): void {
    const allowed = this.captionsAllowed && !this.protectedMedia;
    $<HTMLButtonElement>('#toggle-captions').classList.toggle('hidden', !allowed);
    $<HTMLElement>('#asr-controls').classList.toggle('hidden', !allowed || !this.selfCanSpeak);
    $<HTMLButtonElement>('#captions-clear').classList.toggle('hidden', !allowed || this.selfRole !== 'host');
    $<HTMLButtonElement>('#live-notes-btn').classList.toggle('hidden', !allowed || this.selfRole !== 'host' || !this.summaryGatewayReady);
    const statusEl = document.getElementById('asr-status');
    if (statusEl && !this.asrStatusCode) this.setAsrStatus('idle');

    const trState = this.captionTranslator?.getState();
    const trStatusEl = document.getElementById('asr-translate-status');
    const trDownloadBtn = document.getElementById('asr-translate-download') as HTMLButtonElement | null;
    if (trState && trStatusEl && trDownloadBtn) {
      let trText = '';
      if (!trState.supported) {
        trText = t('asr.translate.unsupported');
      } else if (trState.status === 'checking') {
        trText = t('asr.translate.checking');
      } else if (trState.status === 'ready') {
        trText = t('asr.translate.ready', { target: trState.targetLang });
      } else if (trState.status === 'downloading' && trState.pendingPair) {
        trText = t('asr.translate.downloading', {
          source: trState.pendingPair.source,
          target: trState.pendingPair.target,
          pct: String(trState.downloadPercent ?? 0),
        });
      } else if (trState.status === 'download-needed' && trState.pendingPair) {
        trText = t('asr.translate.downloadNeeded', {
          source: trState.pendingPair.source,
          target: trState.pendingPair.target,
        });
      } else if (trState.status === 'pair-unavailable' && trState.pendingPair) {
        trText = t('asr.translate.unavailable', {
          source: trState.pendingPair.source,
          target: trState.pendingPair.target,
        });
      } else if (trState.status === 'error') {
        trText = t('asr.translate.error');
      }
      trStatusEl.textContent = trText;
      const showDownload = trState.status === 'download-needed' && !!trState.pendingPair;
      trDownloadBtn.classList.toggle('hidden', !showDownload);
      if (showDownload && trState.pendingPair) {
        trDownloadBtn.textContent = t('asr.translate.downloadBtn', {
          source: trState.pendingPair.source,
          target: trState.pendingPair.target,
        });
      }
    }

    const log = $<HTMLDivElement>('#transcript-log');
    const empty = $<HTMLElement>('#transcript-empty');
    const partials = [...this.captionState.partials.values()];
    const hasAny = this.captionState.entries.length > 0 || partials.length > 0;
    empty.classList.toggle('hidden', hasAny);
    const panelOpen = !$<HTMLElement>('#transcript-panel').classList.contains('hidden');
    if (panelOpen) {
      const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
      const frag = document.createDocumentFragment();
      const baseTs = this.captionState.entries[0]?.ts ?? Date.now();
      for (const entry of this.captionState.entries) {
        const row = document.createElement('div');
        row.className = 'transcript-item';
        const meta = document.createElement('div');
        meta.className = 'transcript-meta';
        const who = document.createElement('strong');
        who.textContent = entry.displayName;
        const stamp = document.createElement('span');
        stamp.textContent = formatOffsetLabel(entry.ts - baseTs);
        const tag = document.createElement('span');
        tag.className = 'transcript-lang';
        tag.textContent = entry.lang;
        meta.append(who, stamp, tag);
        const body = document.createElement('div');
        body.textContent = entry.text;
        row.append(meta, body);
        const translatedText = this.captionTranslator?.getTranslation(entry.id);
        if (translatedText && trState && trState.targetLang !== 'off') {
          const translatedRow = document.createElement('div');
          translatedRow.className = 'transcript-translation';
          const trTag = document.createElement('span');
          trTag.className = 'transcript-lang';
          trTag.textContent = trState.targetLang;
          translatedRow.append(trTag, document.createTextNode(` ${translatedText}`));
          row.append(translatedRow);
        }
        frag.append(row);
      }
      for (const p of partials) {
        const row = document.createElement('div');
        row.className = 'transcript-item is-partial';
        const meta = document.createElement('div');
        meta.className = 'transcript-meta';
        const who = document.createElement('strong');
        who.textContent = p.displayName;
        const tag = document.createElement('span');
        tag.className = 'transcript-lang';
        tag.textContent = p.lang;
        meta.append(who, tag);
        const body = document.createElement('div');
        body.textContent = p.text;
        row.append(meta, body);
        frag.append(row);
      }
      log.replaceChildren(frag);
      if (stick) log.scrollTop = log.scrollHeight;
    }

    const overlay = $<HTMLElement>('#caption-overlay');
    const showOverlay = allowed && this.captionOverlayOn && !this.rest.paused && hasAny;
    if (!showOverlay) {
      overlay.hidden = true;
      overlay.replaceChildren();
      return;
    }
    const overlayLines: Array<{
      name: string;
      lang: string;
      text: string;
      partial: boolean;
      translation?: string;
      targetLang?: string;
    }> = [];
    for (const entry of this.captionState.entries.slice(-2)) {
      overlayLines.push({
        name: entry.displayName,
        lang: entry.lang,
        text: entry.text,
        partial: false,
        translation: this.captionTranslator?.getTranslation(entry.id),
        targetLang: trState && trState.targetLang !== 'off' ? trState.targetLang : undefined,
      });
    }
    for (const p of partials.slice(-2)) {
      overlayLines.push({ name: p.displayName, lang: p.lang, text: p.text, partial: true });
    }
    const frag = document.createDocumentFragment();
    for (const line of overlayLines.slice(-2)) {
      const div = document.createElement('div');
      div.className = `caption-overlay-line${line.partial ? ' is-partial' : ''}`;
      const who = document.createElement('span');
      who.className = 'caption-overlay-name';
      who.textContent = line.name;
      const tag = document.createElement('span');
      tag.className = 'caption-overlay-lang';
      tag.textContent = line.lang;
      const txt = document.createElement('span');
      txt.textContent = line.text;
      div.append(who, tag, txt);
      if (line.translation && line.targetLang) {
        const trDiv = document.createElement('div');
        trDiv.className = 'caption-overlay-translation';
        const trTag = document.createElement('span');
        trTag.className = 'caption-overlay-lang';
        trTag.textContent = line.targetLang;
        const trTxt = document.createElement('span');
        trTxt.textContent = line.translation;
        trDiv.append(trTag, trTxt);
        div.append(trDiv);
      }
      frag.append(div);
    }
    overlay.replaceChildren(frag);
    overlay.hidden = false;
  }

  private async copyTranscript(): Promise<void> {
    const md = formatTranscriptMarkdown(this.captionState.entries, this.roomName);
    try {
      await navigator.clipboard.writeText(md);
      toast(t('captions.copied'), { key: 'captions', tone: 'ok' });
    } catch {
      toast(t('captions.copyError'), { key: 'captions', tone: 'warn' });
    }
  }

  private downloadTranscript(): void {
    const md = formatTranscriptMarkdown(this.captionState.entries, this.roomName);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `transcript-${Date.now()}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private async clearTranscript(): Promise<void> {
    if (this.selfRole !== 'host' || !this.hostRoomId) return;
    try {
      await clearLiveTranscript(this.hostRoomId);
      this.captionState = { entries: [], partials: new Map() };
      this.captionTranslator?.clear();
      this.renderCaptions();
    } catch {
      toast(t('gw.unconfirmed'), { key: 'captions', tone: 'warn' });
    }
  }

  private openLiveSummaryDialog(): void {
    if (this.selfRole !== 'host' || !this.hostRoomId || !this.summaryGatewayReady || this.protectedMedia) return;
    const dialog = $<HTMLDialogElement>('#live-notes-dialog');
    $<HTMLInputElement>('#live-notes-consent').checked = false;
    $<HTMLSelectElement>('#live-notes-language').value = lang() === 'en' ? 'en' : 'vi';
    $('#live-notes-status').textContent = '';
    const errEl = $('#live-notes-error');
    errEl.hidden = true;
    errEl.textContent = '';
    const out = $('#live-notes-output');
    out.hidden = !this.liveSummaryText;
    out.textContent = this.liveSummaryText;
    $('#live-notes-review').hidden = !this.liveSummaryText;
    $('#live-notes-result-actions').hidden = !this.liveSummaryText;
    if (!dialog.open) dialog.showModal();
  }

  private bindLiveSummaryDialog(): void {
    const dialog = $<HTMLDialogElement>('#live-notes-dialog');
    const close = () => {
      this.liveSummaryAbort?.abort();
      this.liveSummaryAbort = null;
      dialog.close();
    };
    $<HTMLButtonElement>('#live-notes-close').addEventListener('click', close);
    $<HTMLButtonElement>('#live-notes-cancel').addEventListener('click', close);
    $<HTMLFormElement>('#live-notes-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (!this.hostRoomId || this.liveSummaryAbort) return;
      const errEl = $('#live-notes-error');
      const statusEl = $('#live-notes-status');
      const submitBtn = $<HTMLButtonElement>('#live-notes-submit');
      const consent = $<HTMLInputElement>('#live-notes-consent').checked;
      if (!consent) {
        errEl.textContent = t('gw.consent');
        errEl.hidden = false;
        return;
      }
      const kind = $<HTMLSelectElement>('#live-notes-kind').value as GatewayKind;
      const language = $<HTMLSelectElement>('#live-notes-language').value as GatewayLanguage;
      const controller = new AbortController();
      this.liveSummaryAbort = controller;
      submitBtn.disabled = true;
      errEl.hidden = true;
      statusEl.textContent = t('liveSummary.running');
      try {
        const result = await summarizeLiveRoom(this.hostRoomId, { kind, language, consent: true }, controller.signal);
        if (this.liveSummaryAbort !== controller) return;
        this.liveSummaryText = sanitizeExportText(result.text);
        const out = $('#live-notes-output');
        out.textContent = result.text;
        out.hidden = false;
        $('#live-notes-review').hidden = false;
        $('#live-notes-result-actions').hidden = false;
        statusEl.textContent = '';
      } catch (err) {
        if (this.liveSummaryAbort !== controller) return;
        const code = err instanceof Error ? err.message : 'unconfirmed';
        errEl.textContent = t(`gw.${code}`) === `gw.${code}` ? t('gw.unconfirmed') : t(`gw.${code}`);
        errEl.hidden = false;
        statusEl.textContent = '';
      } finally {
        if (this.liveSummaryAbort === controller) this.liveSummaryAbort = null;
        submitBtn.disabled = false;
      }
    });
    $<HTMLButtonElement>('#live-notes-copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#live-notes-output').textContent || '');
        toast(t('ai.copied'), { key: 'captions', tone: 'ok' });
      } catch {
        toast(t('ai.copyError'), { key: 'captions', tone: 'warn' });
      }
    });
    $<HTMLButtonElement>('#live-notes-download').addEventListener('click', () => {
      const md = this.liveSummaryText || sanitizeExportText($('#live-notes-output').textContent || '');
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `meeting-summary-${Date.now()}.md`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  private addChatMessage(msg: { peerId: string; displayName: string; text: string; ts: number }): void {
    const log = $<HTMLDivElement>('#chat-log');
    const mine = msg.peerId === this.selfId;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    // Consecutive messages from one person within two minutes share a header.
    const grouped = msg.peerId === this.lastChat.peerId && msg.ts - this.lastChat.ts < 120_000;
    this.lastChat = { peerId: msg.peerId, ts: msg.ts };

    const line = document.createElement('div');
    line.className = 'chat-line' + (mine ? ' me' : '') + (grouped ? ' grouped' : '');
    const time = new Date(msg.ts).toLocaleTimeString(lang() === 'vi' ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
    line.innerHTML =
      (grouped
        ? ''
        : `<div class="chat-head"><span class="chat-name">${esc(mine ? t('you') : msg.displayName)}</span><time>${time}</time></div>`) +
      `<div class="chat-text">${esc(msg.text)}</div>`;
    log.appendChild(line);
    while (log.childElementCount>300) log.firstElementChild?.remove();

    const open = !$<HTMLElement>('#chat-panel').classList.contains('hidden');
    if (mine || nearBottom) log.scrollTop = log.scrollHeight;
    if (!open && !mine) this.chatUnread++;
    this.renderBadges();
  }

  // ---- rendering ---------------------------------------------------------

  private render(): void {
    if (!this.speakerChecked) { this.speakerChecked = true; void this.fillSpeakerSelect(); }
    if ($<HTMLElement>('#meeting-screen').classList.contains('hidden')) return;
    if (!this.rest.paused && this.socket?.connected) this.renderStage();
    this.renderPeople();
    this.renderBadges();
    this.renderControls();
    this.renderQuality(this.quality?.sample ?? { rttMs: null, lossPercent: null, state: 'normal' });
    this.renderPartStatus();
    this.renderCaptions();
  }

  // What happened to each part this tab sent: sending, confirmed by the
  // server, unclear (no usable answer) or refused. Drive export is separate.
  private renderPartStatus(): void {
    const box = $('#rec-parts');
    if (!box) return;
    const rows = this.recParts.list();
    const kept = this.queueList;
    box.classList.toggle('hidden', rows.length === 0 && kept.length === 0 && !queueEnabled(localStorage.getItem(QUEUE_SETTING)));
    box.replaceChildren();
    if (rows.length === 0 && kept.length === 0 && !queueEnabled(localStorage.getItem(QUEUE_SETTING))) return;
    const title = document.createElement('strong');
    title.textContent = t('rec.parts.title');
    box.append(title);
    for (const row of [...rows].reverse()) {
      const line = document.createElement('div');
      line.className = `rec-part ${row.state}`;
      const num = document.createElement('span');
      num.textContent = t('rec.parts.part', { n: String(row.part) });
      const state = document.createElement('span');
      state.className = 'rec-part-state';
      state.textContent = t(PART_STATE_KEY[row.state]);
      line.append(num, state);
      if ((row.state === 'unclear' || row.state === 'rejected') && this.recParts.kept(row.part)) {
        const again = document.createElement('button');
        again.type = 'button';
        again.className = 'rec-part-resend';
        again.textContent = t('rec.part.resend');
        again.setAttribute('aria-label', `${t('rec.part.resend')} — ${t('rec.parts.part', { n: String(row.part) })}`);
        again.onclick = () => { void this.resendPart(row.part); };
        line.append(again);
      }
      box.append(line);
    }
    const note = document.createElement('span');
    note.className = 'rec-parts-note';
    note.textContent = t('rec.parts.note');
    box.append(note);
    if (kept.length) {
      const keptTitle = document.createElement('strong');
      keptTitle.textContent = t('rec.queue.title');
      box.append(keptTitle);
      for (const item of kept) {
        const line = document.createElement('div');
        line.className = 'rec-part';
        const num = document.createElement('span');
        num.textContent = t('rec.parts.part', { n: String(item.part) });
        line.append(num);
        const send = document.createElement('button');
        send.type = 'button';
        send.className = 'rec-part-resend';
        send.textContent = t('rec.part.resend');
        send.onclick = () => { void this.resendQueued(item.key); };
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'rec-part-resend';
        del.textContent = t('rec.queue.remove');
        del.onclick = () => { void this.removeQueued(item.key); };
        line.append(send, del);
        box.append(line);
      }
      const keptNote = document.createElement('span');
      keptNote.className = 'rec-parts-note';
      keptNote.textContent = t('rec.queue.note');
      box.append(keptNote);
    }
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'rec-part-resend';
    toggle.textContent = queueEnabled(localStorage.getItem(QUEUE_SETTING)) ? t('rec.queue.turnOff') : t('rec.queue.turnOn');
    toggle.onclick = () => { this.toggleQueue(); };
    box.append(toggle);
    if (this.hostEmail && queueEnabled(localStorage.getItem(QUEUE_SETTING)) && this.queueLoaded !== this.hostEmail) {
      this.queueLoaded = this.hostEmail;
      void this.loadQueue();
    }
  }

  private queue(): LocalQueue | undefined {
    if (!this.hostEmail) return undefined;
    if (!this.recQueue) this.recQueue = new LocalQueue(new IdbQueueStore(), () => this.hostEmail);
    return this.recQueue;
  }

  private toggleQueue(): void {
    const on = queueEnabled(localStorage.getItem(QUEUE_SETTING));
    if (on) localStorage.removeItem(QUEUE_SETTING);
    else {
      localStorage.setItem(QUEUE_SETTING, 'on');
      // Parts that already failed before the switch was on are still held in
      // memory; keep them too instead of asking for a new recording.
      for (const row of this.recParts.list()) {
        const kept = this.recParts.kept(row.part);
        if (kept) void this.keepLocally(row.part, kept.blob, kept.upload, this.recSection);
      }
    }
    this.queueList = [];
    this.queueLoaded = undefined;
    this.renderPartStatus();
  }

  private async loadQueue(): Promise<void> {
    const queue = this.queue();
    if (!queue) return;
    try {
      await queue.prune();
      this.queueList = await queue.list();
    } catch { this.queueList = []; }
    this.renderPartStatus();
  }

  private async keepLocally(part: number, blob: Blob, upload: { url: string; meta: string }, section: string): Promise<void> {
    if (!queueEnabled(localStorage.getItem(QUEUE_SETTING))) return;
    const queue = this.queue();
    const row = this.recParts.list().find((r) => r.part === part);
    if (!queue || !row) { console.warn('rec-queue: skip', { host: !!this.hostEmail, row: !!row }); return; }
    try {
      const saved = await queue.save({ key: partKey(this.hostEmail, section, part), owner: this.hostEmail, part,
        name: row.name, size: blob.size, savedAt: Date.now(), url: upload.url, meta: upload.meta }, blob);
      console.warn('rec-queue: saved', saved, { section, part, size: blob.size });
      if (saved) await this.loadQueue();
    } catch (error) { console.warn('rec-queue: save failed', error); }
  }

  private async resendQueued(key: string): Promise<void> {
    const queue = this.queue();
    if (!queue) return;
    const found = await queue.take(key);
    if (!found) { await this.loadQueue(); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 60000);
    try {
      const resp = await fetch(found.item.url, { method: 'POST', credentials: 'same-origin',
        headers: { 'X-OpenRoom': '1', 'X-OpenRoom-Part': found.item.meta }, body: found.blob, signal: controller.signal });
      if (!resp.ok) { toast(t('rec.part.rejected'), { tone: 'error', key: 'rec-queue-send' }); return; }
      const result = await resp.json();
      if (!result.ok || result.size !== found.blob.size) { toast(t('rec.part.unclear'), { tone: 'error', key: 'rec-queue-send' }); return; }
      await queue.remove(key);
      toast(t('rec.part.resent'), { tone: 'ok', key: 'rec-queue-send' });
    } catch {
      toast(t('rec.part.unclear'), { tone: 'error', key: 'rec-queue-send' });
    } finally {
      window.clearTimeout(timer);
      await this.loadQueue();
    }
  }

  private async removeQueued(key: string): Promise<void> {
    const queue = this.queue();
    if (!queue) return;
    try { await queue.remove(key); } catch { /* storage blocked */ }
    await this.loadQueue();
  }

  private narrowDock = false;

  // Keep keyboard order in sync with the two short rows. Move only Leave,
  // not the device buttons, when permission changes or the phone rotates.
  private placeLeaveButton(): void {
    const compact = this.selfRole === 'guest' && this.selfCanSpeak && this.narrowDock;
    $('.controls').classList.toggle('compact-speaker', compact);
    const after = $(compact ? '#cam-btn' : '#break-open');
    const leave = $('#leave-btn');
    if (leave.previousElementSibling === after) return;
    const focused = document.activeElement === leave;
    after.after(leave);
    if (focused) leave.focus({ preventScroll: true });
  }

  private renderControls(): void {
    const isListener = this.selfRole === 'guest' && !this.selfCanSpeak;
    const guestSpeaker = this.selfRole === 'guest' && this.selfCanSpeak;
    const self = this.peers.get(this.selfId);
    $('#finish-speaking-btn').classList.toggle('hidden', !guestSpeaker);
    this.placeLeaveButton();
    const raiseBtn = $<HTMLButtonElement>('#raise-hand-btn');
    raiseBtn.classList.toggle('hidden', !isListener);
    raiseBtn.classList.toggle('waiting', this.selfHandRaised);
    raiseBtn.querySelector('.cue-label')!.textContent = t(this.selfHandRaised ? 'raise.lower' : 'raise.hand');
    for (const id of ['#mic-btn', '#cam-btn', '#share-btn']) {
      $<HTMLButtonElement>(id).classList.toggle('hidden', isListener);
    }

    // The note above the dock always says what the person can do next.
    const note = $<HTMLElement>('#listen-banner');
    let text = '';
    if (isListener && this.selfHandRaised) {
      const mine = this.peers.get(this.selfId)?.handRaisedAt || Date.now();
      const ahead = [...this.peers.values()].filter((p) => p.handRaised && p.id !== this.selfId && p.handRaisedAt <= mine);
      text = t('listen.queue', { n: String(ahead.length + 1) });
    } else if (isListener) {
      text = t('listen.banner');
    } else if (guestSpeaker && self?.shareId && !this.screen.busy) {
      text = t(self.shareApproved ? 'share.ready' : 'share.waiting');
    } else if (this.selfRole === 'host' && this.inviteCode && this.peers.size <= 1) {
      text = t('stage.alone.host', { code: this.inviteCode });
    }
    if (note.textContent !== text) note.textContent = text;
    note.classList.toggle('hidden', !text);

    // Listen-only: the viewer stops camera video; audio and screen stay.
    const listenOn = this.receiveMode === 'listen';
    const receiveBtn = $<HTMLButtonElement>('#receive-btn');
    receiveBtn.classList.toggle('on', listenOn);
    receiveBtn.setAttribute('aria-pressed', String(listenOn));
    receiveBtn.title = t(listenOn ? 'receive.titleOn' : 'receive.title');
    receiveBtn.setAttribute('aria-label', receiveBtn.title);
    const receiveIcon = listenOn ? 'video-off' : 'video';
    const receiveIco = receiveBtn.querySelector<HTMLElement>('.ico');
    if (receiveIco && receiveIco.dataset.icon !== receiveIcon) {
      receiveIco.dataset.icon = receiveIcon;
      receiveIco.innerHTML = icon(receiveIcon);
    }
    const receiveNote = $<HTMLElement>('#receive-note');
    // A listener already has the guidance pill above; do not stack two notes.
    const receiveText = listenOn && !text ? t('receive.note') : '';
    if (receiveNote.textContent !== receiveText) receiveNote.textContent = receiveText;
    receiveNote.classList.toggle('hidden', !receiveText);

    // Show what is actually being sent: no producer means the device is off.
    const micOff = this.micMuted || !this.micProducer;
    const camOff = this.camOff || !this.webcamProducer;
    const micBtn = $<HTMLButtonElement>('#mic-btn');
    const camBtn = $<HTMLButtonElement>('#cam-btn');
    const micIcon = micOff ? 'mic-off' : 'mic';
    const camIcon = camOff ? 'video-off' : 'video';
    if (micBtn.dataset.icon !== micIcon) {
      micBtn.dataset.icon = micIcon;
      micBtn.querySelector('.mic-symbol')!.innerHTML = icon(micIcon);
    }
    if (camBtn.dataset.icon !== camIcon) {
      camBtn.dataset.icon = camIcon;
      camBtn.innerHTML = icon(camIcon);
    }
    micBtn.classList.toggle('off', micOff);
    camBtn.classList.toggle('off', camOff);
    micBtn.setAttribute('aria-pressed', String(!micOff));
    camBtn.setAttribute('aria-pressed', String(!camOff));
    const share = $<HTMLButtonElement>('#share-btn');
    const shareLabel = this.screen.busy ? 'share.stop' : !guestSpeaker || self?.shareApproved ? 'share.title'
      : self?.shareId ? 'share.cancel' : 'share.request';
    share.title = t(shareLabel);
    share.setAttribute('aria-label', share.title);
    share.setAttribute('aria-pressed', String(!!this.screen.producer));
    share.classList.toggle('on', !!this.screen.producer);
    share.classList.toggle('guest-share', guestSpeaker);
    share.classList.toggle('pending', shareLabel === 'share.cancel');
    const shareText = share.querySelector<HTMLElement>('.cue-label')!;
    shareText.hidden = !guestSpeaker;
    shareText.textContent = guestSpeaker ? share.title : '';
    share.disabled = !this.sendTransport;

    const recBtn = $<HTMLButtonElement>('#record-btn');
    recBtn.classList.toggle('hidden', !!this.protectedMedia || this.selfRole !== 'host');
    recBtn.classList.toggle('on', this.recStatus === 'recording');
    // Every state has an icon, so the button still reads when the label is hidden on phones.
    const recIcons = { idle: 'circle', recording: 'square', saving: 'refresh-cw', saved: 'check', failed: 'alert-triangle' };
    const recKey = this.recStatus === 'recording' ? 'stop' : this.recStatus === 'idle' ? 'start' : this.recStatus;
    const recSig = `${this.recStatus}|${lang()}`;
    if (recBtn.dataset.sig !== recSig) {
      recBtn.dataset.sig = recSig;
      recBtn.innerHTML = `${icon(recIcons[this.recStatus], 16)}<span class="btn-label">${t(`record.${recKey}`)}</span>`;
    }
    recBtn.title = t(`record.${recKey}`);
    recBtn.disabled = this.recStatus === 'saving' || (this.recStatus !== 'recording' && !this.recordGuard.canStart());
    recBtn.setAttribute('aria-label',recBtn.title);
  }

  private openConnectionInfo(): void {
    const dialog = $<HTMLDialogElement>('#conn-dialog');
    this.renderQuality(this.quality?.sample ?? { rttMs: null, lossPercent: null, state: 'normal' });
    if (!dialog.open) dialog.showModal();
    $('#conn-done').focus();
  }

  /** Personal panel: the number is always the latest sample for this tab. */
  private renderQuality(sample: QualitySample): void {
    const rtt = $<HTMLElement>('#conn-rtt');
    const text = sample.rttMs === null ? t('conn.noData') : t('conn.rttValue', { ms: String(sample.rttMs) });
    if (rtt.textContent !== text) rtt.textContent = text;
    const loss = $<HTMLElement>('#conn-loss');
    const lossText = sample.lossPercent === null
      ? t('conn.noData')
      : t('conn.lossValue', { pct: String(sample.lossPercent) });
    if (loss.textContent !== lossText) loss.textContent = lossText;
    loss.dataset.state = sample.state;
    // The hint only appears after sustained loss; it never switches mode itself.
    const weak = sample.state === 'weak';
    const warn = $<HTMLElement>('#net-warning');
    // The element is hidden by class, not by the hidden attribute.
    warn.classList.toggle('hidden', !weak);
    if (weak) {
      const text = $<HTMLElement>('#net-warning-text');
      const message = t('net.weak');
      if (text.textContent !== message) text.textContent = message;
      $<HTMLButtonElement>('#net-listen').hidden = this.receiveMode === 'listen';
    }
  }

  private renderBadges(): void {
    $<HTMLSpanElement>('#people-count').textContent = String(this.peers.size);

    let hands = 0, shares = 0;
    if (this.selfRole === 'host' && this.socket?.connected) {
      for (const peer of this.peers.values()) {
        if (peer.handRaised) hands++;
        if (peer.shareId && !peer.shareApproved) shares++;
      }
    }
    const people = [t('toggle.people'), String(this.peers.size)];
    for (const [id, count, key] of [
      ['#waiting-badge', this.requests.size, 'waiting.count'],
      ['#hands-badge', hands, 'hand.count'],
      ['#share-badge', shares, 'share.count'],
    ] as const) {
      const badge = $(id);
      badge.hidden = !count;
      if (!count) continue;
      const number = badge.querySelector('.cue-count')!;
      if (number.textContent !== String(count)) number.textContent = String(count);
      const label = t(key, { n: String(count) });
      badge.title = label;
      people.push(label);
    }
    $('#toggle-people').setAttribute('aria-label', people.join(', '));
    const unread = $<HTMLElement>('#chat-unread');
    unread.hidden = this.chatUnread === 0;
    unread.textContent = this.chatUnread > 9 ? '9+' : String(this.chatUnread);

    $<HTMLElement>('#chat-empty').classList.toggle('hidden', $<HTMLDivElement>('#chat-log').childElementCount > 0);
  }

  // ---- stage -------------------------------------------------------------

  /**
   * Keep shared screens in both modes. The default stage shows presenters;
   * a host gallery page shows the selected guests, including listeners.
   */
  private tileModels(gallery?: PeerPublic[]): TileModel[] {
    const screens: TileModel[] = [];
    const cams = new Map<string, RemoteVideo>();
    for (const v of this.remoteVideos.values()) {
      if (v.appData.mediaType === 'screen') {
        const name = this.peerName(v.peerId);
        screens.push({
          key: `s:${v.consumerId}`,
          kind: 'screen',
          peerId: v.peerId,
          name,
          label: t('tile.screen', { name }),
          track: v.track,
          consumerId: v.consumerId,
          micOff: false,
          speaking: false,
          producerId: v.producerId,
        });
      } else if (!v.paused && (!gallery || v.track.readyState === 'live')) {
        cams.set(v.peerId, v);
      }
    }

    // RP-38: the presenter sees their own shared screen too, so the pointer has
    // a surface to point at that matches what everyone else is looking at.
    const ownScreen = this.screen.producer?.track;
    if (ownScreen && ownScreen.readyState === 'live' && !gallery) {
      const ownName = this.peerName(this.selfId);
      screens.push({
        key: 's:self',
        kind: 'screen',
        peerId: this.selfId,
        name: ownName,
        label: t('tile.screen', { name: ownName }),
        track: ownScreen,
        consumerId: null,
        micOff: false,
        speaking: false,
        producerId: this.screen.producer?.id ?? null,
      });
    }

    const speaking = new Set(this.speakerIds);
    const people: TileModel[] = [];
    for (const p of gallery ?? this.peers.values()) {
      if (!gallery && !p.canSpeak) continue;
      if (p.id === this.selfId) {
        const own = this.webcamProducer ? this.localStream?.getVideoTracks()[0] : undefined;
        people.push({
          key: 'self',
          kind: 'self',
          peerId: p.id,
          name: p.displayName,
          label: `${p.displayName} (${t('you')})`,
          track: own && own.readyState === 'live' ? own : null,
          consumerId: null,
          micOff: this.micMuted || !this.micProducer,
          speaking: speaking.has(p.id),
        });
      } else {
        const cam = gallery && (!p.canSpeak || !p.hasVideo) ? undefined : cams.get(p.id);
        people.push({
          key: `p:${p.id}`,
          kind: 'peer',
          peerId: p.id,
          name: p.displayName,
          label: p.displayName,
          track: cam?.track ?? null,
          consumerId: cam?.consumerId ?? null,
          micOff: !p.hasAudio,
          speaking: speaking.has(p.id),
        });
      }
    }
    const joined = (m: TileModel): number => this.peers.get(m.peerId)?.joinedAt ?? 0;
    if (!gallery) people.sort((a, b) => Number(!!b.track) - Number(!!a.track) || joined(a) - joined(b));
    return [...screens, ...people];
  }

  /**
   * Ask the server to stop or resume camera video for this viewer. Audio and
   * screen sharing are never affected and other participants stay unchanged.
   */
  private async setReceiveMode(mode: 'all' | 'listen'): Promise<void> {
    const socket = this.socket;
    if (!socket?.connected || this.receiveMode === mode) return;
    const previous = this.receiveMode;
    this.receiveMode = mode;
    if (mode === 'listen' && this.galleryIndex !== null) {
      // The camera page needs cameras; leave it instead of showing empty tiles.
      this.galleryIndex = null;
      this.renderStage();
    }
    this.renderControls();
    socket.timeout(5000).emit('receive-mode:set', { mode }, (err: Error | null, ack?: { ok?: boolean }) => {
      if (this.socket !== socket) return;
      if (!err && ack?.ok) return;
      if (this.receiveMode === mode) this.receiveMode = previous;
      this.renderControls();
      toast(t('receive.error'), { key: 'receive', tone: 'warn' });
    });
  }

  // Select by admission order, not camera availability. Sending the visible
  // IDs once lets the SFU follow subsequent camera starts/stops on this page.
  private syncGallery(width: number): PeerPublic[] | undefined {
    const host = this.selfRole === 'host';
    $('#gallery-controls').hidden = !host;
    if (!host) return;
    const page = this.galleryIndex === null ? null :
      galleryPage(this.peers.values(), this.galleryIndex, this.galleryBudget, width);
    $('#toggle-gallery').setAttribute('aria-pressed', String(!!page));
    $('#gallery-pager').hidden = !page;
    if (page) {
      this.galleryIndex = page.index;
      $<HTMLButtonElement>('#gallery-prev').disabled = page.index === 0;
      $<HTMLButtonElement>('#gallery-next').disabled = page.index === page.pages - 1;
      const counter = $('#gallery-page');
      const value = `${page.index + 1} / ${page.pages}`;
      if (counter.textContent !== value) counter.textContent = value;
    }

    const peerIds = page?.guests.map(p => p.id) ?? null;
    const last = this.galleryRequest;
    if (peerIds?.length !== last?.length || peerIds?.some((id, i) => id !== last?.[i])) {
      this.galleryRequest = peerIds;
      this.socket.timeout(5000).emit('gallery:set', { peerIds }, (err: Error | null, ack: { ok?: boolean }) => {
        // A departure or a newer page may already have superseded this request.
        if (!peerIds || this.galleryRequest !== peerIds || (!err && ack?.ok)) return;
        if (!this.socket.connected || this.rest.paused) return;
        this.galleryIndex = null;
        this.renderStage();
        toast(t('gallery.error'), { key: 'gallery', tone: 'warn' });
      });
    }
    return page?.guests;
  }

  private renderStage(): void {
    const grid = $<HTMLDivElement>('#video-grid');
    const gallery = this.syncGallery(grid.clientWidth);
    grid.classList.toggle('gallery', !!gallery);
    const models = this.tileModels(gallery);
    this.models = models;

    // A new screen share takes the stage even if the viewer had chosen the grid.
    const hasScreen = models.some((m) => m.kind === 'screen');
    if (hasScreen && !this.hadScreen) this.screenInGrid = false;
    this.hadScreen = hasScreen;

    const wanted = new Set(models.map((m) => m.key));
    for (const [key, el] of this.tiles) {
      if (wanted.has(key)) continue;
      this.dropTile(el);
      this.tiles.delete(key);
    }
    for (const m of models) {
      let el = this.tiles.get(m.key);
      if (!el) {
        el = document.createElement('div');
        el.className = 'tile is-new';
        el.dataset.key = m.key;
        el.innerHTML =
          `<div class="tile-name"><span class="tile-mic">${icon('mic-off', 14)}</span><span class="tile-label"></span><span class="tile-role" data-i18n="role.host">${t('role.host')}</span></div>` +
          `<button type="button" class="tile-pin" data-pin>${icon('pin', 16)}</button>`;
        if (m.kind === 'screen') {
          el.insertAdjacentHTML('afterbegin', '<div class="screen-viewport"><div class="screen-picture"></div></div>');
        }
        this.tiles.set(m.key, el);
        grid.appendChild(el);
      }
      this.syncTile(el, m);
    }

    // Waiting for the host, or a host viewing an empty class.
    let empty = grid.querySelector<HTMLElement>('.stage-empty');
    if (!models.length) {
      if (!empty) {
        empty = document.createElement('div');
        empty.className = 'stage-empty';
        grid.appendChild(empty);
      }
      empty.innerHTML =
        `<div class="empty-icon">${icon('users', 30)}</div>` +
        `<p class="stage-empty-title">${esc(this.roomName || 'OpenRoom')}</p>` +
        `<p class="muted">${t(gallery ? 'gallery.empty' : 'stage.waiting')}</p>`;
    } else {
      empty?.remove();
    }

    this.layoutStage();
  }

  private syncTile(el: HTMLElement, m: TileModel): void {
    el.classList.toggle('screen', m.kind === 'screen');
    el.classList.toggle('speaking', m.speaking);
    el.classList.toggle('mic-off', m.micOff && m.kind !== 'screen');
    el.classList.toggle('is-host', m.kind !== 'screen' && this.peers.get(m.peerId)?.role === 'host');
    const label = el.querySelector<HTMLElement>('.tile-label')!;
    if (label.textContent !== m.label) {
      label.textContent = m.label;
      label.title = m.label;
    }

    // Pointer, ink and decoded picture use the very same coordinate space,
    // including when a grid cell and the shared window have different shapes.
    const picture = m.kind === 'screen' ? el.querySelector<HTMLElement>('.screen-picture')! : el;
    if (m.kind === 'screen') {
      let dot = el.querySelector<HTMLElement>('.screen-pointer');
      if (!dot) {
        dot = document.createElement('div');
        dot.className = 'screen-pointer';
        dot.hidden = true;
        picture.append(dot);
      }
      const at = this.pointers.get(m.peerId);
      dot.hidden = !at;
      if (at) {
        dot.style.left = `${(at.x * 100).toFixed(2)}%`;
        dot.style.top = `${(at.y * 100).toFixed(2)}%`;
      }
      if (m.peerId === this.selfId && el.dataset.pointerBound !== '1') {
        el.dataset.pointerBound = '1';
        let lastSent = 0;
        picture.addEventListener('pointermove', (event) => {
          if (!this.socket?.connected) return;
          const now = Date.now();
          if (now - lastSent < 50) return;
          lastSent = now;
          const box = picture.getBoundingClientRect();
          if (!box.width || !box.height) return;
          const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
          const y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
          this.socket.emit('pointer:move', { x, y });
        });
      }
    }

    if (m.kind === 'screen') this.syncAnnotLayer(el, picture, m);

    const trackId = m.track?.id ?? '';
    if (el.dataset.track !== trackId) {
      this.tileTrackCleanup.get(el)?.();
      this.tileTrackCleanup.delete(el);
      el.dataset.track = trackId;
      let video = el.querySelector('video');
      if (m.track) {
        if (!video) {
          video = document.createElement('video');
          video.autoplay = true;
          video.playsInline = true;
          video.muted = true; // audio is played by the shared <audio> element
          if (m.kind === 'self') video.className = 'mirror';
          // A shared window can change size mid-call; the stage follows it.
          if (m.kind === 'screen') {
            const source = video;
            source.addEventListener('resize', () => {
              if (!source.isConnected || !source.videoWidth || !source.videoHeight) return;
              picture.style.setProperty('--slide-aspect', String(source.videoWidth / source.videoHeight));
              this.layoutStage();
            });
          }
          picture.prepend(video);
        }
        video.srcObject = new MediaStream([m.track]);
        if (m.kind !== 'self') {
          const track = m.track;
          const onUnmute = () => {
            if (!el.hidden && video && video.paused) void video.play().catch(() => {});
          };
          track.addEventListener('unmute', onUnmute);
          this.tileTrackCleanup.set(el, () => track.removeEventListener('unmute', onUnmute));
        }
        void video.play().catch(() => {});
        el.querySelector('.tile-avatar')?.remove();
      } else if (video) {
        video.srcObject = null;
        video.remove();
      }
    }
    if (!m.track && !el.querySelector('.tile-avatar')) {
      const avatar = document.createElement('div');
      avatar.className = `tile-avatar tone-${toneOf(m.name)}`;
      avatar.textContent = this.avatar(m.name);
      el.prepend(avatar);
    }
  }

  private dropTile(el: HTMLElement): void {
    this.inkObservers.get(el)?.disconnect();
    this.inkObservers.delete(el);
    if (el.dataset.key === 's:self') {
      this.screenTools?.remove();
      this.screenTools = undefined;
      this.annotDraft = null;
    }
    this.tileTrackCleanup.get(el)?.();
    this.tileTrackCleanup.delete(el);
    this.motion.drop(el);
    const video = el.querySelector('video');
    if (video) video.srcObject = null;
    el.remove();
  }

  /** Position every tile. Runs on each render and whenever the stage resizes. */
  private layoutStage(): void {
    const grid = $<HTMLDivElement>('#video-grid');
    const W = grid.clientWidth;
    const H = grid.clientHeight;
    const models = this.models;
    const toggle = $<HTMLButtonElement>('#toggle-layout');
    if (!W || !H) {
      if (document.hidden || this.recRun?.active) this.syncVideoConsumers();
      return;
    }
    const gap = W < 600 ? 8 : 12;

    const keys = new Set(models.map((m) => m.key));
    const gallery = this.galleryIndex !== null;
    if (!gallery && this.pinnedKey && !keys.has(this.pinnedKey)) this.pinnedKey = null;
    const screenKey = models.find((m) => m.kind === 'screen')?.key ?? null;
    const spotlight =
      !gallery && models.length > 1 &&
      (this.layoutMode === 'spotlight' || !!this.pinnedKey || (!!screenKey && !this.screenInGrid));
    this.spotlightActive = spotlight;
    toggle.setAttribute('aria-pressed', String(spotlight));
    toggle.disabled = !gallery && models.length < 2;
    grid.classList.toggle('solo', models.length < 2);

    const placed = new Map<string, Rect>();
    let mainKey: string | null = null;
    let hidden = 0;
    let moreRect: Rect | null = null;

    // When there are more tiles than slots, the last slot becomes "+N" and the
    // slot before it goes to whoever is speaking among the hidden ones.
    const clip = (list: TileModel[], cap: number): TileModel[] => {
      if (list.length <= cap) return list;
      const shown = list.slice(0, cap - 1);
      const hot = list.slice(cap - 1).find((m) => m.speaking);
      if (hot && shown.length) shown[shown.length - 1] = hot;
      hidden = list.length - shown.length;
      return shown;
    };

    if (spotlight) {
      mainKey = this.pinnedKey ?? screenKey;
      if (!mainKey) {
        // Follow the dominant speaker, but stay put between speakers.
        const dominant = models.find((m) => m.kind === 'peer' && m.peerId === this.dominantId);
        if (dominant) this.autoMainKey = dominant.key;
        if (!this.autoMainKey || !keys.has(this.autoMainKey)) {
          this.autoMainKey = (models.find((m) => m.kind === 'peer') ?? models[0]).key;
        }
        mainKey = this.autoMainKey;
      }
      const main = models.find((m) => m.key === mainKey)!;
      // A shared screen keeps its own shape; until the first frame arrives assume 16:9.
      const video = main.kind === 'screen' ? this.tiles.get(main.key)?.querySelector('video') : null;
      const aspect = main.kind === 'screen' ? (video?.videoWidth ? video.videoWidth / video.videoHeight : 16 / 9) : undefined;
      const plan = spotlightPlan(W, H, gap, models.length > 1, aspect);
      const shown = clip(
        models.filter((m) => m !== main),
        plan.slots.length,
      );
      placed.set(main.key, plan.main);
      shown.forEach((m, i) => placed.set(m.key, plan.slots[i]));
      if (hidden) moreRect = plan.slots[shown.length] ?? null;
    } else {
      // A share is additional to the visible page. Never replace a requested
      // guest with a +N tile, even on a narrow stage.
      const shown = gallery ? models : clip(models, gridCapacity(W));
      const rects = gridRects(shown.length + (hidden ? 1 : 0), W, H, gap);
      shown.forEach((m, i) => placed.set(m.key, rects[i]));
      if (hidden) moreRect = rects[shown.length] ?? null;
    }

    const place = (el: HTMLElement, r: Rect): void => {
      const x = Math.round(r.x), y = Math.round(r.y), w = Math.round(r.w), h = Math.round(r.h);
      const pos = `${x},${y},${w},${h}`;
      if (el.dataset.pos !== pos) {
        el.dataset.pos = pos;
        el.style.transform = `translate(${x}px, ${y}px)`;
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
      }
    };

    this.visibleVideoWidths.clear();
    for (const m of models) {
      const el = this.tiles.get(m.key)!;
      const r = placed.get(m.key);
      el.hidden = !r;
      // A clipped filmstrip can hide the presenter. Keep the rail's height
      // stable to avoid a resize loop as the last slot appears/disappears.
      if (m.key === 's:self' && this.screenTools) this.screenTools.style.visibility = r ? '' : 'hidden';
      this.motion.camera(el, m.kind, !!this.peers.get(m.peerId)?.hasVideo, m.track);
      const pinned = !gallery && this.pinnedKey === m.key;
      el.classList.toggle('main', m.key === mainKey);
      el.classList.toggle('pinned', pinned);
      el.classList.toggle('small', !!r && r.w < 200);
      const pin = el.querySelector<HTMLButtonElement>('.tile-pin')!;
      const pinLabel = t(pinned ? 'tile.unpin' : 'tile.pin', { name: m.label });
      pin.setAttribute('aria-pressed', String(pinned));
      pin.setAttribute('aria-label', pinLabel);
      pin.title = pinLabel;
      const video = el.querySelector('video');
      if (r) {
        place(el, r);
        if (el.classList.contains('is-new')) {
          void el.offsetWidth; // commit the first position without animating from 0,0
          el.classList.remove('is-new');
        }
        if (video && video.paused) void video.play().catch(() => {});
        if (m.consumerId) this.visibleVideoWidths.set(m.consumerId, r.w);
      } else if (video && !video.paused) {
        video.pause();
      }
    }
    this.syncVideoConsumers();

    if (moreRect && hidden) {
      if (!this.moreTile) {
        this.moreTile = document.createElement('button');
        this.moreTile.type = 'button';
        this.moreTile.className = 'tile tile-more';
      }
      const more = this.moreTile;
      if (!more.isConnected) grid.appendChild(more);
      const sig = `${hidden}|${lang()}`;
      if (more.dataset.sig !== sig) {
        more.dataset.sig = sig;
        more.innerHTML = `<span class="more-num">+${hidden}</span><span class="more-label">${t('tile.more')}</span>`;
      }
      more.title = t('tile.more.title');
      more.classList.toggle('small', moreRect.w < 200);
      place(more, moreRect);
    } else {
      this.moreTile?.remove();
    }
  }

  /** Pause invisible video consumers and resume visible/recorded ones at the right simulcast layer. */
  private syncVideoConsumers(): void {
    if (!this.socket?.connected || this.rest.paused) return;
    const recording = !!this.recRun?.active;
    let recordingCellWidth: number | undefined;
    if (recording) {
      let count = this.localStream?.getVideoTracks().some((t) => t.readyState === 'live') ? 1 : 0;
      if (this.screen.producer?.track?.readyState === 'live') count++;
      for (const v of this.remoteVideos.values()) {
        if (!v.paused && v.track.readyState === 'live') count++;
      }
      recordingCellWidth = 1280 / Math.ceil(Math.sqrt(Math.max(count, 1)));
    }
    const snapshots = [...this.remoteVideos.values()].map((v) => ({
      consumerId: v.consumerId,
      isScreen: v.appData.mediaType === 'screen',
      producerPaused: v.paused,
      clientPaused: v.clientPaused,
      spatialLayer: this.layerByConsumer.get(v.consumerId),
    }));
    const plan = planVideoConsumerUpdates(snapshots, this.visibleVideoWidths, {
      pageHidden: document.hidden,
      recording,
      recordingCellWidth,
      selectLayer: selectSpatialLayer,
    });
    for (const consumerId of plan.pause) {
      const v = this.remoteVideos.get(consumerId);
      if (v) v.clientPaused = true;
      this.socket.emit('pauseConsumer', { consumerId });
    }
    for (const item of plan.resume) {
      const v = this.remoteVideos.get(item.consumerId);
      if (v) v.clientPaused = false;
      if (item.spatialLayer !== undefined) this.layerByConsumer.set(item.consumerId, item.spatialLayer);
      this.socket.emit('resumeConsumer', item);
    }
    for (const item of plan.layers) {
      this.layerByConsumer.set(item.consumerId, item.spatialLayer);
      this.socket.emit('setPreferredLayers', item);
    }
  }

  private toggleLayout(): void {
    const leaveGallery = this.galleryIndex !== null;
    this.galleryIndex = null;
    if (this.spotlightActive) {
      this.layoutMode = 'grid';
      this.pinnedKey = null;
      this.screenInGrid = true;
    } else {
      this.layoutMode = 'spotlight';
      this.screenInGrid = false;
    }
    localStorage.setItem('openroom:layout', this.layoutMode);
    if (leaveGallery) this.renderStage();
    else this.layoutStage();
  }

  private avatar(name: string): string {
    return name.trim().slice(0, 1).toUpperCase() || '?';
  }

  private peerName(peerId: string): string {
    return this.peers.get(peerId)?.displayName ?? peerId;
  }

  // ---- roster ------------------------------------------------------------

  private resetRoster(): void {
    for (const rows of Object.values(this.rosterRows)) rows.clear();
    $<HTMLDivElement>('#people-list').replaceChildren();
  }

  /**
   * Three groups: the raise-hand queue (oldest first), people who may speak,
   * and listeners. Rows are reused by peer id, so a row never moves under the
   * pointer while people keep joining, and keyboard focus survives updates.
   */
  private renderPeople(): void {
    if ($<HTMLElement>('#people-panel').classList.contains('hidden')) return;
    const list = $<HTMLDivElement>('#people-list');
    const hadFocus = list.contains(document.activeElement);

    if (!list.childElementCount) {
      list.innerHTML = (['queue', 'presenter', 'listener'] as const)
        .map(
          (k) =>
            `<section class="roster-sec" data-sec="${k}"><h3><span class="sec-title"></span><span class="sec-count"></span></h3><div class="roster-rows"></div></section>`,
        )
        .join('') + '<div class="roster-foot"></div>';
    }

    const q = fold(this.rosterQuery.trim());
    const all = [...this.peers.values()].filter((p) => !q || fold(p.displayName).includes(q));
    const groups: Record<RosterKind, PeerPublic[]> = {
      queue: all.filter((p) => p.handRaised).sort((a, b) => a.handRaisedAt - b.handRaisedAt),
      presenter: all
        .filter((p) => p.canSpeak)
        .sort((a, b) => Number(b.role === 'host') - Number(a.role === 'host') || a.joinedAt - b.joinedAt),
      listener: all
        .filter((p) => !p.canSpeak && !p.handRaised)
        .sort((a, b) => collator.compare(a.displayName, b.displayName)),
    };
    const listenerTotal = groups.listener.length;
    if (!this.rosterExpanded) groups.listener = groups.listener.slice(0, LISTENER_PAGE);

    const titles: Record<RosterKind, string> = {
      queue: t('people.queue'),
      presenter: t('people.presenters'),
      listener: t('people.listeners'),
    };
    const speaking = new Set(this.speakerIds);
    for (const kind of ['queue', 'presenter', 'listener'] as const) {
      const sec = list.querySelector<HTMLElement>(`[data-sec="${kind}"]`)!;
      const count = kind === 'listener' ? listenerTotal : groups[kind].length;
      sec.hidden = count === 0;
      sec.querySelector('.sec-title')!.textContent = titles[kind];
      sec.querySelector('.sec-count')!.textContent = String(count);
      this.syncRows(sec.querySelector<HTMLElement>('.roster-rows')!, kind, groups[kind], speaking);
    }

    const foot = list.querySelector<HTMLElement>('.roster-foot')!;
    let footHtml = '';
    if (!all.length && q) {
      footHtml =
        `<p class="panel-empty">${t('people.none', { q: esc(this.rosterQuery.trim()) })}</p>` +
        `<button type="button" class="ghost compact" data-act="clear">${t('people.clear')}</button>`;
    } else if (listenerTotal > groups.listener.length) {
      footHtml = `<button type="button" class="ghost compact" data-act="all">${t('people.showAll', { n: String(listenerTotal) })}</button>`;
    }
    if (foot.dataset.html !== footHtml) {
      foot.dataset.html = footHtml;
      foot.innerHTML = footHtml;
    }

    // The row that held focus is gone (approved, dismissed): keep focus in the panel.
    if (hadFocus && !list.contains(document.activeElement)) {
      (list.querySelector<HTMLElement>('[data-act="approve"]') ?? $<HTMLInputElement>('#people-search')).focus();
    }
  }

  private syncRows(container: HTMLElement, kind: RosterKind, peers: PeerPublic[], speaking: Set<string>): void {
    const rows = this.rosterRows[kind];
    const wanted = new Set(peers.map((p) => p.id));
    for (const [id, row] of rows) {
      if (wanted.has(id)) continue;
      row.remove();
      rows.delete(id);
    }
    const isHost = this.selfRole === 'host' && !this.rest.paused;
    peers.forEach((p, i) => {
      let row = rows.get(p.id);
      if (!row) {
        row = document.createElement('div');
        row.className = 'person';
        row.dataset.id = p.id;
        rows.set(p.id, row);
      }
      const self = p.id === this.selfId;
      const coord = isHost || (this.assistant && !this.rest.paused);
      const sig = [kind, p.displayName, p.role, p.hasAudio, p.hasVideo, p.hasScreen, p.shareId, p.shareApproved, self, isHost, coord].join('|');
      if (row.dataset.sig !== sig) {
        row.dataset.sig = sig;
        row.innerHTML = this.rowHtml(kind, p, self, isHost, coord);
      }
      if (kind === 'queue') row.querySelector('.q-num')!.textContent = String(i + 1);
      row.classList.toggle('speaking', kind === 'presenter' && speaking.has(p.id));
      if (container.children[i] !== row) container.insertBefore(row, container.children[i] ?? null);
    });
  }

  // `coord` adds the speaking controls an assistant shares with a host (RP-23);
  // host-only controls still follow `isHost`.
  private rowHtml(kind: RosterKind, p: PeerPublic, self: boolean, isHost: boolean, coord = isHost): string {
    const name = esc(p.displayName);
    let meta = '';
    let actions = '';
    if (kind === 'presenter') {
      if (p.role === 'host') meta += `<span class="role-badge host">${t('role.host')}</span>`;
      meta += `<span class="dev${p.hasAudio ? '' : ' off'}">${icon(p.hasAudio ? 'mic' : 'mic-off', 15)}</span>`;
      meta += `<span class="dev${p.hasVideo ? '' : ' off'}">${icon(p.hasVideo ? 'video' : 'video-off', 15)}</span>`;
      if (p.hasScreen) meta += `<span class="dev">${icon('monitor', 15)}</span>`;
      if (coord && p.role === 'guest') {
        if (p.shareId) {
          const button = (act: string, label: string, style: string) =>
            `<button type="button" class="${style}" data-act="${act}" data-share-id="${esc(p.shareId!)}" aria-label="${label}: ${name}">${label}</button>`;
          const decisions = p.shareApproved
            ? button('stop-share', t(p.hasScreen ? 'share.stop' : 'share.revoke'), 'revoke')
            : button('approve-share', t('share.allow'), 'approve') + button('decline-share', t('share.decline'), 'ghost compact');
          actions = `<span class="share-actions">${icon('monitor', 16)}${decisions}</span>`;
        }
        actions += `<button type="button" class="revoke" data-act="revoke" aria-label="${t('people.revoke', { name })}">${t('revoke')}</button>`;
      }
    } else if (kind === 'queue' && coord) {
      actions =
        `<button type="button" class="approve" data-act="approve" aria-label="${t('people.grant', { name })}">${t('people.approve')}</button>` +
        `<button type="button" class="ghost icon-only row-icon" data-act="dismiss" title="${t('people.dismiss')}" aria-label="${t('people.dismiss')}: ${name}">${icon('x', 16)}</button>`;
    } else if (kind === 'listener' && coord) {
      const label = t('people.grant', { name });
      actions = `<button type="button" class="ghost icon-only row-icon" data-act="approve" title="${label}" aria-label="${label}">${icon('mic', 16)}</button>`;
    }
    if (isHost && !self && p.role === 'guest') {
      const on = (p as unknown as { assistant?: boolean }).assistant === true;
      const alabel = t(on ? 'assistant.off' : 'assistant.on', { name });
      actions += `<button type="button" class="ghost compact" data-act="assistant" data-on="${on ? '0' : '1'}" aria-pressed="${on}" aria-label="${alabel}">${t(on ? 'assistant.off' : 'assistant.on')}</button>`;
      const label = t('remove.action');
      actions += `<button type="button" class="ghost icon-only row-icon" data-act="remove" aria-haspopup="dialog" title="${label}" aria-label="${label}: ${name}">${icon('log-out', 17)}</button>`;
    }
    return (
      // In the queue the position replaces the initial: the order is what the host needs.
      (kind === 'queue'
        ? '<span class="person-avatar q-num"></span>'
        : `<span class="person-avatar tone-${toneOf(p.displayName)}">${esc(this.avatar(p.displayName))}</span>`) +
      `<span class="person-main"><span class="person-name">${name}${self ? ` <span class="you-tag">(${t('you')})</span>` : ''}</span>` +
      (meta ? `<span class="person-meta">${meta}</span>` : '') +
      '</span>' +
      (actions ? `<span class="person-actions">${actions}</span>` : '')
    );
  }
}

new App();
void showBranding();
