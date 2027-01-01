import { discardCaptcha } from '../captcha.js';
import { RoomShield } from '../roomShield.js';
import { admissionEvents } from '../verifyGuest.js';
import { refreshAdmission, requiresCheck, syncAdmission, verifyGuest } from '../verifyGuest.js';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type http from 'node:http';
import { Server } from 'socket.io';
import type * as mediasoup from 'mediasoup';
import { SfuManager } from '../sfu/SfuManager.js';
import { Room } from '../sfu/Room.js';
import { Peer } from '../sfu/Peer.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { store, type RoomRecord } from '../store.js';
import { address, allowInvite } from '../joinLimit.js';
import {
  allowHandshake, allowRetry, guestFailed, guestRisk, guestSucceeded, reserveUnjoined, retryKey, holdProofAttempt, takeProofAttempt,
} from '../protection.js';
import { WaitingRoom } from './WaitingRoom.js';
import { activeInvite, inviteEvents } from '../invites.js';
import { sameOrigin, sessionCookie } from '../browserSession.js';
import { canHost, currentRoom } from '../roomAccess.js';
import { validateSession, watchSession, type Session } from '../auth.js';
import { preserveManagerTails, type ManagerRecorder, logMeetingEvent, touchMeetingPeak, memberStatus, pause, resume, stop } from '../sessions.js';
import { isReactionIcon, ReactionLimiter } from '../reactions.js';
import { closeAttendance, noteAttendance } from '../attendance-store.js';
import { QUESTION_INTERVAL_MS, QuestionStore } from '../questions.js';
import { PollStore } from '../poll.js';
import { normalizeAgenda } from '../agenda.js';
import { normalizeLinks } from '../links.js';
import { boardStoreFor } from '../boardRegistry.js';
import { normalizePointer, pointerAllowed } from '../pointer.js';
import { annotationStoreFor } from '../annotations.js';
import { dropGroupRegistry, groupRegistryFor, groupsBlock, isGroupRoom } from '../groups.js';
import { distribute, verifyPlan, type Candidate } from '../groupAssign.js';
import { planTimer, remainingSeconds } from '../groupTimer.js';
import { CAPTION_LANGUAGE, CaptionSession, captionProviderFor, captionsAvailable, openaiCaptionTranslator } from '../captions.js';
import { readAI } from '../aiSettings.js';
import { recordJoin } from '../usageStats.js';
import { departmentForRoom } from '../usageSampler.js';
import { canApproveGuests, canCoordinateSpeak, canGrantAssistant, isAssistant } from '../assistants.js';
import { MAX_COMMIT_CHARS, MAX_PARTIAL_CHARS, roomTranscripts, sanitizeCaptionText, validCaptionLang } from '../roomTranscript.js';
import { isSummaryGatewayReady } from '../summaryGateway.js';
import type { ChatMessage, PeerRole } from '../types.js';

const questionStores = new Map<string, QuestionStore>();

// Same rule as questions: the poll store is resolved per room on first use,
// never captured while the socket is still outside any room.
const pollStores = new Map<string, PollStore>();
// RP-38: which peer is sharing a screen right now (peerId -> producerId).
const screenProducers = new Map<string, string>();
function pollStoreFor(roomId: string): PollStore {
  let store = pollStores.get(roomId);
  if (!store) { store = new PollStore(); pollStores.set(roomId, store); }
  return store;
}

// One store per room, created on first use. It must not be captured when the
// socket connects: at that moment the peer has not joined a room yet.
function questionStoreFor(roomId: string): QuestionStore {
  let store = questionStores.get(roomId);
  if (!store) { store = new QuestionStore(); questionStores.set(roomId, store); }
  return store;
}

const ROOM_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const entryState = (room: RoomRecord) => room.entry ?? { paused: false, revision: 0 };

type Ack = ((resp: unknown) => void) | undefined;

/**
 * socket.io signaling. Maps each socket to one Peer (peer.id === socket.id).
 *
 * Access model:
 *   - host/admin (authenticated) → `join` with { roomId } and a session cookie → can speak
 *     immediately and manage the room (approve/revoke guests).
 *   - guest → `join` with { inviteCode } → listen-only; must raise hand and be
 *     approved before producing audio/video.
 */
export function createSignalingServer(httpServer: http.Server, sfu: SfuManager): Server {
  // A broken verification vault must not disable host access or silently admit guests.
  try { refreshAdmission(); } catch { logger.error('Guest verification unavailable'); }
  const io = new Server(httpServer, {
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 4e6,
    connectTimeout: 15_000,
    // Engine.IO calls allowRequest only for new polling/websocket sessions,
    // not polls or an upgrade carrying an established sid.
    allowRequest(req, done) {
      const ok = allowHandshake(address(req), !!validateSession(sessionCookie(req)));
      done(ok ? null : 'rate-limited', ok);
    },
  });

  // Check upgrades and subsequent polling requests as well as handshakes.
  // Same-origin XHR GETs often have Fetch Metadata but no Origin header.
  io.engine.use((req: http.IncomingMessage, _res: unknown, next: (err?: Error) => void) => {
    const localPoll = req.method === 'GET' && !req.headers.upgrade &&
      req.headers['sec-fetch-site'] === 'same-origin';
    const allowed = req.headers.origin !== undefined ? sameOrigin(req) : !sessionCookie(req) || localPoll;
    next(allowed ? undefined : new Error('forbidden'));
  });

  // Track the transport, not just the namespace. An Engine.IO client may
  // never join the namespace or may disconnect it without closing the sid.
  const idle = new WeakMap<http.IncomingMessage, () => void>();
  function arm(req: http.IncomingMessage, close: () => void): void {
    if (idle.has(req)) return;
    const release = reserveUnjoined(address(req), !!validateSession(sessionCookie(req)));
    if (!release) return close();
    const timer = setTimeout(() => {
      disarm(req);
      close();
    }, 90_000);
    timer.unref?.();
    idle.set(req, () => { clearTimeout(timer); release(); });
  }
  function disarm(req: http.IncomingMessage): void {
    idle.get(req)?.();
    idle.delete(req);
  }
  io.engine.on('connection', connection => {
    const req = connection.request;
    connection.once('close', () => disarm(req));
    arm(req, () => connection.close(true));
  });

  function notifyHosts(roomId: string, event: string, data: unknown): void {
    for (const p of sfu.getRoom(roomId)?.listPeers() ?? []) {
      if (p.role === 'host' || isAssistant(p)) io.to(p.id).emit(event, data);
    }
  }
  const lobby = new WaitingRoom(notifyHosts);
  inviteEvents.on('changed', (roomId: string) => {
    lobby.invalidate(roomId);
    for (const p of sfu.getRoom(roomId)?.listPeers() ?? []) {
      if (p.role === 'host') io.to(p.id).emit('invite:changed');
    }
  });
  const shields = new Map<string, RoomShield>();
  const updateShields = () => { for (const shield of shields.values()) shield.configure(); };
  admissionEvents.on('settings', updateShields);
  const refreshTimer = setInterval(() => { if (shields.size) syncAdmission(); }, 5000);
  refreshTimer.unref();
  httpServer.once('close', () => {
    clearInterval(refreshTimer);
    admissionEvents.off('settings', updateShields);
  });
  const boundRooms = new Set<string>();
  // One recording host stopping must not hide another host's notice.
  const recorders = new Map<string, Map<string, ManagerRecorder | undefined>>();
  function setRecording(id: string, peerId: string, session: Session | null): void {
    const peers = recorders.get(id) ?? new Map<string, ManagerRecorder | undefined>();
    const before = peers.size > 0;
    if (session) {
      // The host middleware checked this session against the current room.
      const room = currentRoom(id);
      peers.set(peerId, session.role === 'host' && room?.ownerId && room.departmentId &&
        room.hostEmail !== session.email && room.e2ee === undefined
        ? { session, ownerId: room.ownerId, departmentId: room.departmentId } : undefined);
    } else peers.delete(peerId);
    if (peers.size) recorders.set(id, peers);
    else recorders.delete(id);
    if (before !== (peers.size > 0)) io.to(id).emit('recording:state', !before);
  }

  // RP-42: one return timer per main room. Cleared when the room closes.
  const groupTimers = new Map<string, { endsAt: number; handles: NodeJS.Timeout[] }>();
  // RP-47: live captions, per room, created only after a speaker agrees.
  const captionSessions = new Map<string, CaptionSession>();
  const groupMemberIds = (mainId: string): string[] =>
    groupRegistryFor(mainId).list().flatMap((g) => g.members);
  const broadcastGroupTimer = (mainId: string, payload: { endsAt: number; secondsLeft: number } | null): void => {
    io.to(mainId).emit('group:timer', payload);
    for (const id of groupMemberIds(mainId)) io.to(id).emit('group:timer', payload);
  };
  const clearGroupTimer = (mainId: string, announce = false): void => {
    const timer = groupTimers.get(mainId);
    if (!timer) return;
    for (const handle of timer.handles) clearTimeout(handle);
    groupTimers.delete(mainId);
    if (announce) broadcastGroupTimer(mainId, null);
  };

  function bindRoom(room: Room): void {
    if (boundRooms.has(room.id)) return;
    shields.set(room.id, new RoomShield((event, data) => notifyHosts(room.id, event, data)));
    boundRooms.add(room.id);

    room.on('consumer:new', (peer: Peer, consumer, producer, ownerId: string) => {
      io.to(peer.id).emit('newConsumer', {
        consumerId: consumer.id,
        producerId: producer.id,
        kind: consumer.kind,
        rtpParameters: consumer.rtpParameters,
        peerId: ownerId,
        appData: producer.appData,
        paused: !!consumer.paused,
        producerPaused: consumer.producerPaused,
      });
    });
    room.on('consumer:closed', (peer: Peer, consumerId: string) => {
      io.to(peer.id).emit('consumerClosed', { consumerId });
    });
    room.on('consumer:paused', (peer: Peer, consumerId: string) => {
      io.to(peer.id).emit('consumerPaused', { consumerId });
    });
    room.on('consumer:resumed', (peer: Peer, consumerId: string) => {
      io.to(peer.id).emit('consumerResumed', { consumerId });
    });
    room.on('producer:closed', (peer: Peer, producerId: string) => {
      io.to(room.id).emit('producerClosed', { peerId: peer.id, producerId });
      // RP-38: the pointer disappears when the share it pointed at stops.
      if (screenProducers.get(peer.id) === producerId) {
        screenProducers.delete(peer.id);
        io.to(room.id).emit('pointer', { peerId: peer.id, x: 0, y: 0, active: false });
        // RP-39: the layer goes with the screen it was drawn on.
        annotationStoreFor(room.id).clear(producerId);
        io.to(room.id).emit('annot', { peerId: peer.id, producerId, strokes: [] });
      }
    });
    // One peer's state changed (mic, camera, hand, permission). Send just that
    // peer: rebroadcasting the whole roster costs O(N^2) bytes in a 500-person room.
    room.on('peer:updated', (peer: Peer) => {
      if (!peer.closed) io.to(room.id).emit('peerUpdated', peer.publicInfo());
    });
    room.on('speakers', (peerIds: string[]) => {
      io.to(room.id).emit('speakers', { peerIds });
    });
    room.on('dominant', (peerId: string | null) => {
      io.to(room.id).emit('dominantSpeaker', { peerId });
    });
    room.on('chat', (message: ChatMessage) => {
      io.to(room.id).emit('chat', message);
    });
    room.on('closed', () => {
      // RP-40: groups live and die with the room that opened them.
      if (!isGroupRoom(room.id)) {
        clearGroupTimer(room.id);
        for (const { groupId, members } of groupRegistryFor(room.id).closeAll()) {
          for (const memberId of members) {
            io.sockets.sockets.get(memberId)?.emit('group:closed', { reason: 'main-closed' });
          }
          try { sfu.getRoom(groupId)?.close(); } catch { /* noop */ }
        }
        dropGroupRegistry(room.id);
      }
      captionSessions.get(room.id)?.stopAll();
      captionSessions.delete(room.id);
      roomTranscripts.clear(room.id);
      shields.get(room.id)?.silence();
      shields.delete(room.id);
      boundRooms.delete(room.id);
      const active = recorders.get(room.id);
      recorders.delete(room.id);
      if (store.data.meetings[room.id]?.closedAt || !Object.values(store.data.rooms).some(r => r.roomId === room.id)) {
        // HTTP closure removes the invite first; capture active recorders before disconnect.
        if (active) preserveManagerTails(room.id, active.values());
        io.to(room.id).emit('meeting:ended');
        io.in(room.id).disconnectSockets(true);
      }
    });
  }

  io.on('connection', (socket) => {
    const trackIdle = () => arm(socket.request, () => {
      if (socket.conn) socket.conn.close(true);
      else socket.disconnect(true);
    });
    trackIdle();
    let roomId: string | null = null;
    // RP-40: the main room this socket joined; a group move changes roomId only.
    let mainRoomId: string | null = null;
    let peer: Peer | null = null;

    const ackErr = (ack: Ack, error: string): void => ack?.({ error });

    const announce = (changed: Peer): void => {
      if (roomId) io.to(roomId).emit('peerUpdated', changed.publicInfo());
    };

    const session = validateSession(sessionCookie(socket.request));
    let unwatch: (() => void) | undefined;
    const endSession = () => {
      socket.emit('session:ended');
      socket.disconnect(true);
    };
    socket.use((_event, next) => {
      if (peer?.role === 'host') {
        const record = roomId && currentRoom(roomId);
        if (!session?.active() || !record || !canHost(session, record)) return endSession();
      }
      next();
    });
    let joining = false;
    let cancelWaiting: (() => void) | undefined;
    let generation = 0;
    socket.on('protection:set', (data: unknown, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (!roomId || peer?.role !== 'host' || !session?.active() ||
          sfu.getRoom(roomId)?.getPeer(socket.id) !== peer) return ackErr(ack, 'forbidden');
      const shield = shields.get(roomId);
      if (!shield || !data || typeof data !== 'object' || !('active' in data) || typeof data.active !== 'boolean' ||
          !('revision' in data) || typeof data.revision !== 'number' || !Number.isSafeInteger(data.revision)) {
        return ackErr(ack, 'invalid-protection');
      }
      const ok = shield.change(data.active, data.revision);
      ack({ ok, protection: shield.state() });
    });
    socket.on('entry:set', (data: unknown, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (!roomId || peer?.role !== 'host' || !session?.active() ||
          sfu.getRoom(roomId)?.getPeer(socket.id) !== peer) return ackErr(ack, 'forbidden');
      const record = store.data.rooms[store.data.meetings[roomId]?.inviteCode];
      if (!record || record.roomId !== roomId) return ackErr(ack, 'room-not-found');
      if (!data || typeof data !== 'object' || !('paused' in data) || typeof data.paused !== 'boolean' ||
          !('revision' in data) || !Number.isSafeInteger(data.revision)) return ackErr(ack, 'invalid-entry');
      const current = entryState(record);
      if (data.revision !== current.revision) return ack?.({ error: 'stale-entry', entry: current });
      if (data.paused === current.paused) return ack?.({ ok: true, entry: current });
      const previous = record.entry;
      record.entry = { paused: data.paused, revision: current.revision + 1 };
      try { store.save(); }
      catch {
        if (previous) record.entry = previous;
        else delete record.entry;
        return ackErr(ack, 'storage');
      }
      // Silence all hosts before removing pending rows. Existing peers and their media stay intact.
      notifyHosts(roomId, 'entry:state', record.entry);
      if (record.entry.paused) shields.get(roomId)?.silence();
      if (record.entry.paused) lobby.invalidate(roomId, 'entry-paused');
      ack?.({ ok: true, entry: record.entry });
    });
    // A host may grant or revoke the assistant flag for a guest in the room.
    socket.on('assistant:set', (data: any, ack: Ack) => {
      if (!roomId || !peer || !session?.active() || sfu.getRoom(roomId)?.getPeer(socket.id) !== peer) return ackErr(ack, 'forbidden');
      const target = sfu.getRoom(roomId)?.getPeer(String(data?.peerId ?? ''));
      if (!target || !canGrantAssistant(peer, target)) return ackErr(ack, 'forbidden');
      target.assistant = data?.on === true;
      io.to(target.id).emit('assistant:state', { assistant: target.assistant });
      notifyHosts(roomId, 'assistant:changed', { peerId: target.id, assistant: target.assistant });
      ack?.({ ok: true });
    });
    socket.on('waiting:decide', (data: any, ack: Ack) => {
      // A host must still hold a live session; an assistant is a guest and
      // never has one, so the session check applies to hosts only.
      if (!roomId || !peer || !canApproveGuests(peer) ||
          sfu.getRoom(roomId)?.getPeer(socket.id) !== peer) return ackErr(ack, 'forbidden');
      if (peer.role === 'host' && !session?.active()) return ackErr(ack, 'forbidden');
      if (typeof data?.admit !== 'boolean' || !lobby.decide(roomId, data.id, data.admit)) {
        return ackErr(ack, 'not-waiting');
      }
      ack?.({ ok: true });
    });
    const onBreak = () => !!(roomId && store.data.meetings[roomId]?.clock?.pause);
    socket.on('join', async (data: any, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (peer || joining) return ackErr(ack,'already-joined');
      joining = true;
      const attempt = generation;
      let key: string | undefined;
      try {
        const displayName = (typeof data?.displayName === 'string' ? data.displayName.slice(0, 512) : '')
          .trim()
          .slice(0, config.maxDisplayNameLength);
        const deny = (reason: string) => ackErr(ack,
          allowInvite(socket.request, false, socket) ? reason : 'rate-limited');
        if (!displayName) return deny('missing-display-name');

        const role: PeerRole = data?.role === 'host' ? 'host' : 'guest';
        let targetRoomId: string | null = null;
        let e2ee: string | undefined;
        let email = '';
        let inviteCode = '';

        let entryRevision = 0;
        if (role === 'host') {
          if (!session?.active()) return deny('unauthorized');
          const rawRoomId = typeof data?.roomId === 'string' && data.roomId.length <= 128 ? data.roomId.trim() : '';
          if (!ROOM_ID_RE.test(rawRoomId)) return deny('invalid-room-id');
          const rec = Object.values(store.data.rooms).find((r) => r.roomId === rawRoomId);
          if (!rec) return deny('room-not-found');
          if (!canHost(session, rec)) return deny('forbidden');
          if (data?.e2ee !== rec.e2ee) return ackErr(ack, 'e2ee-required');
          e2ee = rec.e2ee;
          targetRoomId = rawRoomId;
          email = session.email;
        } else {
          inviteCode = typeof data?.inviteCode === 'string' && data.inviteCode.length <= 128
            ? data.inviteCode.trim().toUpperCase() : '';
          const rec = activeInvite(inviteCode);
          key = retryKey(rec?.roomId ?? '', data?.guestSession);
          const continuation = rec && takeProofAttempt(socket, inviteCode, entryState(rec).revision, key, data?.captchaId);
          if (!continuation && !allowInvite(socket.request, !!rec, socket)) return ackErr(ack, 'rate-limited');
          // Check the public mode commitment before enqueueing and discarding
          // the payload. It is neither a secret nor a substitute for admission.
          if (!rec || data?.e2ee !== rec.e2ee) {
            if (!allowRetry(key)) return ackErr(ack, 'rate-limited');
            guestFailed(key);
            return ackErr(ack, rec ? 'e2ee-required' : 'invalid-invite');
          }
          e2ee = rec.e2ee;
          targetRoomId = rec.roomId;
          if (rec.entry?.paused) return ackErr(ack, 'entry-paused');
          entryRevision = entryState(rec).revision;
          syncAdmission();
          const risk = continuation ?? guestRisk(rec.roomId, key);
          // The server-held attempt binds both the accounting credit and the proof
          // to this socket, invitation, entry revision and tab. Never validate a
          // proof after a pause/reopen, even if the widget answer is correct.
          if (!continuation && (data?.captchaId !== undefined || data?.captchaToken !== undefined)) {
            discardCaptcha(socket);
            guestFailed(key);
            return ackErr(ack, risk.allowed ? 'captcha-failed' : 'rate-limited');
          }
          if (!risk.allowed) return ackErr(ack, 'rate-limited');
          const shield = shields.get(rec.roomId);
          const protection = shield?.state();
          if (risk.suspicious && data?.captchaId === undefined) shield?.flag();
          if (requiresCheck(risk.suspicious, protection?.active === true, data?.captchaId, data?.captchaToken)) {
            const current = () => socket.connected && generation === attempt && activeInvite(inviteCode) === rec &&
              !rec.entry?.paused && entryState(rec).revision === entryRevision;
            const response = await verifyGuest({
              socket, inviteCode, roomId: rec.roomId, host: socket.request.headers.host ?? '',
              suspicious: risk.suspicious, id: data?.captchaId, token: data?.captchaToken,
              force: protection?.active === true, current,
            });
            if (!socket.connected || generation !== attempt) return;
            if (!current()) return ackErr(ack, rec.entry?.paused ? 'entry-paused' : 'invalid-invite');
            if (shield?.state().revision !== protection?.revision) return ackErr(ack, 'captcha-failed');
            if (response) {
              if (response.captcha) holdProofAttempt(socket, inviteCode, entryRevision, key, response.captcha.id, risk);
              else if (response.error === 'captcha-failed') guestFailed(key);
              return ack?.(response);
            }
          }
          if (rec.waitingRoom) {
            const pending = lobby.enqueue(rec.roomId, displayName, inviteCode);
            if (!pending) {
              guestFailed(key);
              return ackErr(ack, 'room-full');
            }
            disarm(socket.request);
            cancelWaiting = pending.cancel;
            ack?.({ waiting: true });
            ack = result => socket.emit('admission', result);
            data = null; // do not retain the untrusted join payload while waiting
            const error = await pending.result;
            cancelWaiting = undefined;
            if (error === 'cancelled' || error === 'rejected') guestFailed(key);
            if (!socket.connected || generation !== attempt) return;
            if (error) return ackErr(ack, error);
            if (activeInvite(inviteCode) !== rec) return ackErr(ack, 'invalid-invite');
          }
        }

        const room = await sfu.getOrCreateRoom(targetRoomId!);
        if (sfu.getRoom(targetRoomId!) !== room) return ackErr(ack, 'room-not-found');
        if (!store.data.meetings[targetRoomId!] || store.data.meetings[targetRoomId!].closedAt) {
          if (!room.peerCount) room.close();
          return ackErr(ack, 'room-not-found');
        }
        // Other joins may still be awaiting the same router. Room handles idle cleanup.
        if (!socket.connected || generation !== attempt) return ackErr(ack, 'room-not-found');
        if (role === 'guest' && activeInvite(inviteCode)?.roomId !== targetRoomId) {
          return ackErr(ack, 'invalid-invite');
        }
        // Closing and reopening during an asynchronous join must not admit an old request.
        if (role === 'guest') {
          const entry = store.data.rooms[inviteCode]?.entry;
          if (entry?.paused || (entry?.revision ?? 0) !== entryRevision) return ackErr(ack, 'entry-paused');
        }
        const liveSession = role === 'host' ? session : null;
        if (role === 'host') {
          if (!liveSession?.active()) return ackErr(ack, 'unauthorized');
          // Ownership can change while an idle router is being created.
          const current = currentRoom(targetRoomId!);
          if (!current || !canHost(liveSession, current)) return ackErr(ack, 'forbidden');
          if (current.e2ee !== e2ee) return ackErr(ack, 'e2ee-required');
        }
        if (room.peerCount >= config.maxPeersPerRoom) {
          guestFailed(key);
          return ackErr(ack, 'room-full');
        }

        bindRoom(room);

        peer = new Peer(socket.id, displayName, role, email);
        roomId = targetRoomId;
        mainRoomId = targetRoomId;
        room.addPeer(peer);
        disarm(socket.request);
        guestSucceeded(key);
        if (liveSession) unwatch = watchSession(liveSession, endSession);
        socket.join(targetRoomId!);
        const firstHost = role === 'host' && !memberStatus(targetRoomId!).since;
        // RP-53: a join is counted as a join (not a unique person), only when a
        // statistics policy is approved.
        try { recordJoin(departmentForRoom(targetRoomId!)); } catch { /* statistics never block a join */ }
        logMeetingEvent(targetRoomId!, 'joined', displayName, role);
        noteAttendance(targetRoomId!, { id: peer.id, name: displayName, role, ...(peer.email ? { email: peer.email } : {}), from: peer.joinedAt });
        if (firstHost) socket.to(targetRoomId!).emit('meeting:state',memberStatus(targetRoomId!));
        touchMeetingPeak(targetRoomId!, room.peerCount);

        ack?.({
          ok: true,
          e2ee,
          selfId: peer.id,
          roomName: store.data.meetings[targetRoomId!].roomName,
          ...(liveSession ? {
            protection: shields.get(targetRoomId!)?.state(),
            entry: entryState(store.data.rooms[store.data.meetings[targetRoomId!].inviteCode]),
            waiting: lobby.list(targetRoomId!),
            sessionRemainingMs: Math.max(0, liveSession.expiresAt - Date.now()),
          } : {}),
          role,
          canSpeak: peer.canSpeak,
          peers: room.listPeers().map((p) => p.publicInfo()),
          ...room.speakerState,
          clock: memberStatus(targetRoomId!),
          recording: recorders.has(targetRoomId!),
          captionsAllowed: !e2ee,
          summaryGatewayReady: !e2ee && isSummaryGatewayReady(),
          transcriptHistory: !e2ee ? roomTranscripts.recent(targetRoomId!, 50) : [],
          routerRtpCapabilities: room.router.rtpCapabilities,
          forwardPolicy: config.forwardPolicy,
          activeSpeakerVideoCount: config.activeSpeakerVideoCount,
        });

        socket.to(targetRoomId!).emit('peerJoined', peer.publicInfo());
        logger.info(
          `[room:${targetRoomId}] ${role} ${peer.id} joined as "${displayName}" (${room.peerCount} total)`,
        );
      } catch (err) {
        unwatch?.();
        unwatch = undefined;
        logger.error('join failed:', (err as Error).message);
        if (roomId && peer) {
          sfu.getRoom(roomId)?.removePeer(peer.id);
          void socket.leave(roomId);
          roomId = null;
          peer = null;
        }
        ackErr(ack, 'internal-error');
      } finally {
        joining = false;
        if (!peer && socket.connected) trackIdle();
      }
    });

    socket.on('recording:set', (data: any, ack: Ack) => {
      // Expired credentials must never prevent a host from clearing their own notice.
      if (!roomId || peer?.role !== 'host' || sfu.getRoom(roomId)?.getPeer(peer.id) !== peer ||
          typeof data?.active !== 'boolean' || (data.active && (onBreak() || !session?.active()))) {
        return ackErr(ack, 'forbidden');
      }
      setRecording(roomId, peer.id, data.active ? session : null);
      ack?.({ ok: true });
    });

    for (const action of ['pause','resume'] as const) {
      socket.on(`meeting:${action}`, (data: any, ack: Ack) => {
        if (!roomId || peer?.role !== 'host' || !session?.active()) return ackErr(ack,'forbidden');
        const room = sfu.getRoom(roomId);
        if (!room || room.getPeer(peer.id) !== peer) return ackErr(ack,'not-joined');
        try {
          if (action === 'pause') pause(roomId, data?.until ?? null, data?.reason);
          else resume(roomId);
        } catch (err) {
          return ackErr(ack, (err as NodeJS.ErrnoException).code ? 'save-failed' : 'invalid-break');
        }
        if (action === 'pause') {
          if (recorders.delete(roomId)) io.to(roomId).emit('recording:state', false);
          io.to(roomId).emit('caption:clear');
          for (const p of room.listPeers()) {
            const hadRequest = !!p.shareId;
            p.releaseMedia();
            roomTranscripts.dropPeer(p.id);
            if (hadRequest) announce(p);
          }
        }
        const clock = memberStatus(roomId);
        io.to(roomId).emit('meeting:state',clock);
        ack?.({ok:true,clock});
      });
    }

    // An acknowledgement can be delayed while the SFU already owns the port.
    // Scope retries to this peer, direction and media generation, never a new join.
    type Allocation = {
      requestId?: string;
      owner: Peer;
      epoch: number;
      pending: Promise<mediasoup.types.WebRtcTransport>;
    };
    const allocations = new Map<'send' | 'recv', Allocation>();
    socket.on('createTransport', async (data: any, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (!peer || !roomId || peer.closed) return ackErr(ack, 'not-joined');
      if (onBreak()) return ackErr(ack, 'on-break');
      const direction = data?.direction;
      if (direction !== 'send' && direction !== 'recv') return ackErr(ack, 'invalid-direction');
      const requestId = data?.requestId;
      if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(requestId))) {
        return ackErr(ack, 'invalid-request');
      }
      const room = sfu.getRoom(roomId);
      const owner = peer;
      if (!room || room.getPeer(socket.id) !== owner) return ackErr(ack, 'room-not-found');
      const slot = () => direction === 'send' ? owner.sendTransport : owner.recvTransport;
      let existing = allocations.get(direction);
      if (existing && (existing.owner !== owner || existing.epoch !== owner.mediaEpoch)) existing = undefined;
      if (existing && (!requestId || existing.requestId !== requestId) || !existing && slot()) {
        return ackErr(ack, 'transport no longer needed');
      }
      if (direction === 'recv') {
        if (existing && !isDeepStrictEqual(owner.rtpCapabilities, data?.rtpCapabilities)) {
          return ackErr(ack, 'invalid-request');
        }
        if (!existing) owner.rtpCapabilities = data?.rtpCapabilities;
      }
      const allocation = existing ?? {
        requestId, owner, epoch: owner.mediaEpoch, pending: room.createTransport(owner, direction),
      };
      allocations.set(direction, allocation);
      try {
        const transport = await allocation.pending;
        if (!socket.connected || owner !== peer || onBreak() || owner.closed ||
            room.getPeer(socket.id) !== owner || transport.closed || slot() !== transport) {
          return ackErr(ack, 'transport-not-found');
        }
        ack?.({
          ok: true,
          id: transport.id,
          iceParameters: transport.iceParameters,
          iceCandidates: transport.iceCandidates,
          dtlsParameters: transport.dtlsParameters,
          sctpParameters: transport.sctpParameters,
          ...config.transportIce(transport),
          iceTransportPolicy: config.iceTransportPolicy,
        });
      } catch (err) {
        if (allocations.get(direction) === allocation) allocations.delete(direction);
        ackErr(ack, (err as Error).message);
      }
    });

    // Recovery is scoped to one live transport on this socket. Never create a
    // new peer, reuse an invitation as proof of identity, or grant permission.
    const restarting = new WeakSet<mediasoup.types.WebRtcTransport>();
    const lastRestart = new WeakMap<mediasoup.types.WebRtcTransport, number>();
    socket.on('restartIce', async (data: { transportId?: string } | null, ack: Ack) => {
      if (typeof ack !== 'function') return;
      const owner = peer;
      if (!owner || owner.closed || !roomId || sfu.getRoom(roomId)?.getPeer(socket.id) !== owner) {
        return ackErr(ack, 'not-joined');
      }
      if (onBreak()) return ackErr(ack, 'on-break');
      const transport = [owner.sendTransport, owner.recvTransport].find(t => t && t.id === data?.transportId);
      if (!transport || transport.closed) return ackErr(ack, 'transport-not-found');
      const sending = owner.sendTransport === transport;
      if (sending && !owner.canSpeak) return ackErr(ack, 'not-authorized');
      const speakEpoch = owner.speakEpoch;
      const now = Date.now();
      if (restarting.has(transport) || now - (lastRestart.get(transport) ?? -Infinity) < 3000) {
        return ackErr(ack, 'rate-limited');
      }
      restarting.add(transport);
      lastRestart.set(transport, now);
      try {
        const iceParameters = await transport.restartIce();
        if (!socket.connected || !roomId || owner !== peer || owner.closed || onBreak() ||
            sfu.getRoom(roomId)?.getPeer(socket.id) !== owner || transport.closed ||
            (sending ? owner.sendTransport : owner.recvTransport) !== transport ||
            (sending && (!owner.canSpeak || speakEpoch !== owner.speakEpoch))) {
          return ackErr(ack, 'transport-not-found');
        }
        ack({ ok: true, iceParameters });
      } catch {
        ackErr(ack, 'ice-restart-failed');
      } finally {
        restarting.delete(transport);
      }
    });

    // A failed port may stay unreachable even with fresh ICE credentials.
    // Drop just this direction; normal createTransport allocates the next one.
    const lastReset = new Map<'send' | 'recv', number>();
    socket.on('resetMedia', (data: { transportId?: string; direction?: string } | null, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (!peer || peer.closed || !roomId || sfu.getRoom(roomId)?.getPeer(socket.id) !== peer) {
        return ackErr(ack, 'not-joined');
      }
      if (onBreak()) return ackErr(ack, 'on-break');
      const direction = data?.direction;
      if (direction !== 'send' && direction !== 'recv') return ackErr(ack, 'invalid-direction');
      const transport = direction === 'send' ? peer.sendTransport : peer.recvTransport;
      if (!transport || transport.id !== data?.transportId) return ackErr(ack, 'transport-not-found');
      const now = Date.now();
      if (now - (lastReset.get(direction) ?? -Infinity) < 5000) return ackErr(ack, 'rate-limited');
      lastReset.set(direction, now);
      allocations.delete(direction);
      if (direction === 'send') {
        const hadShare = !!peer.shareId;
        peer.clearShare();
        peer.lastAudioActiveAt = 0;
        for (const producer of [...peer.producers.values()]) producer.close();
        peer.sendTransport = null;
        roomTranscripts.dropPeer(peer.id);
        if (hadShare) announce(peer);
      } else {
        for (const consumer of [...peer.consumers.values()]) consumer.close();
        peer.recvTransport = null;
      }
      transport.close();
      ack({ ok: true });
    });

    socket.on('refreshIceServers', (data: { transportId?: string }, ack: Ack) => {
      if (typeof ack !== 'function') return;
      if (!peer || peer.closed || !roomId || sfu.getRoom(roomId)?.getPeer(peer.id) !== peer) {
        return ackErr(ack, 'not-joined');
      }
      if (onBreak()) return ackErr(ack, 'on-break');
      const transport = [peer.sendTransport, peer.recvTransport].find(t => t && t.id === data?.transportId);
      if (!transport || transport.closed) return ackErr(ack, 'transport-not-found');
      const ice = config.transportIce(transport);
      if (!ice.turnRefreshMs) return ackErr(ack, 'not-configured');
      ack({ ok: true, ...ice });
    });

    socket.on('connectTransport', async (data: any, ack: Ack) => {
      if (!peer || !roomId) return ackErr(ack, 'not-joined');
      const room = sfu.getRoom(roomId);
      if (!room) return ackErr(ack, 'room-not-found');
      try {
        await room.connectTransport(peer, data?.transportId, data?.dtlsParameters);
        ack?.({ ok: true });
      } catch (err) {
        ackErr(ack, (err as Error).message);
      }
    });

    socket.on('produce', async (data: any, ack: Ack) => {
      if (!peer || !roomId) return ackErr(ack, 'not-joined');
      if (onBreak()) return ackErr(ack, 'on-break');
      if (!peer.canSpeak) return ackErr(ack, 'not-authorized');
      const room = sfu.getRoom(roomId);
      if (!room) return ackErr(ack, 'room-not-found');
      const kind = data?.kind;
      if (kind !== 'audio' && kind !== 'video') return ackErr(ack, 'invalid-kind');
      if (!peer.mayPublish(kind, data?.appData ?? {})) return ackErr(ack, 'not-authorized');
      if (isGroupRoom(roomId) && data?.appData?.mediaType === 'screen') return ackErr(ack, 'share-disabled-in-group');
      try {
        const producer = await room.produce(
          peer,
          data?.transportId,
          kind,
          data?.rtpParameters,
          data?.appData ?? {},
        );
        if (data?.appData?.mediaType === 'screen') {
          screenProducers.set(peer.id, producer.id);
          // RP-39: a new screen starts with a blank annotation layer.
          annotationStoreFor(roomId).reset(producer.id);
          io.to(roomId).emit('annot', { peerId: peer.id, producerId: producer.id, strokes: [] });
        }
        if (kind === 'audio' && producer.appData?.mediaType !== 'screen') {
          peer.lastAudioActiveAt = Date.now();
        }
        ack?.({ ok: true, id: producer.id });
      } catch (err) {
        ackErr(ack, (err as Error).message);
      }
    });

    socket.on('pauseProducer', async (data: any, ack: Ack) => {
      if (!peer) return ackErr(ack, 'not-joined');
      const producer = peer.producers.get(data?.producerId);
      if (!producer) return ackErr(ack, 'producer-not-found');
      const isMic = producer.kind === 'audio' && producer.appData?.mediaType !== 'screen';
      if (isMic && !producer.paused) peer.lastAudioActiveAt = Date.now();
      try {
        await producer.pause();
      } catch {
        return ackErr(ack, 'producer-closed');
      }
      ack?.({ ok: true });
      announce(peer); // mic/camera state shows on tiles and in the roster
    });

    socket.on('resumeProducer', async (data: any, ack: Ack) => {
      if (!peer) return ackErr(ack, 'not-joined');
      const producer = peer.producers.get(data?.producerId);
      if (!producer) return ackErr(ack, 'producer-not-found');
      const isMic = producer.kind === 'audio' && producer.appData?.mediaType !== 'screen';
      try {
        await producer.resume();
        if (isMic) peer.lastAudioActiveAt = Date.now();
      } catch {
        return ackErr(ack, 'producer-closed');
      }
      ack?.({ ok: true });
      announce(peer);
    });

    socket.on('closeProducer', (data: any) => {
      if (!peer) return;
      const producer = peer.producers.get(data?.producerId);
      if (producer) producer.close();
    });

    socket.on('gallery:set', (data: { peerIds?: unknown } | null, ack: Ack) => {
      const room = roomId && sfu.getRoom(roomId);
      if (!room || peer?.role !== 'host' || !session?.active() || room.getPeer(socket.id) !== peer) {
        return ackErr(ack, 'forbidden');
      }
      if (onBreak()) return ackErr(ack, 'on-break');
      if (!room.setGallery(peer, data?.peerIds)) return ackErr(ack, 'invalid-gallery');
      ack?.({ ok: true });
    });

    // A viewer may stop camera video for itself; audio and screen share stay.
    socket.on('receive-mode:set', (data: { mode?: unknown } | null, ack: Ack) => {
      const room = roomId && sfu.getRoom(roomId);
      if (!room || !peer || room.getPeer(socket.id) !== peer) return ackErr(ack, 'forbidden');
      if (!room.setReceiveMode(peer, data?.mode)) return ackErr(ack, 'invalid-mode');
      ack?.({ ok: true, mode: peer.receiveMode });
    });

    const consumerSeq = new WeakMap<mediasoup.types.Consumer, number>();
    const layerSeq = new WeakMap<mediasoup.types.Consumer, number>();
    const lastKeyframeAt = new WeakMap<mediasoup.types.Consumer, number>();
    const KEYFRAME_MIN_INTERVAL_MS = 1000;

    const parseLayers = (data: any): { spatialLayer: number; temporalLayer?: number } | null => {
      const spatialLayer = Number(data?.spatialLayer);
      if (!Number.isInteger(spatialLayer) || spatialLayer < 0 || spatialLayer > 2) return null;
      if (data?.temporalLayer === undefined) return { spatialLayer };
      const temporalLayer = Number(data.temporalLayer);
      if (!Number.isInteger(temporalLayer) || temporalLayer < 0 || temporalLayer > 2) return null;
      return { spatialLayer, temporalLayer };
    };

    const priorityForLayer = (consumer: mediasoup.types.Consumer, spatialLayer: number): number =>
      consumer.appData?.mediaType === 'screen' ? 3 : spatialLayer >= 2 ? 2 : 1;

    socket.on('setPreferredLayers', async (data: any) => {
      if (!peer || peer.closed) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (!consumer || consumer.closed || consumer.kind !== 'video') return;
      const layers = parseLayers(data);
      if (!layers) return;
      const lseq = (layerSeq.get(consumer) ?? 0) + 1;
      layerSeq.set(consumer, lseq);
      try {
        await consumer.setPreferredLayers(layers);
        if (!consumer.closed && layerSeq.get(consumer) === lseq && typeof consumer.setPriority === 'function') {
          await consumer.setPriority(priorityForLayer(consumer, layers.spatialLayer));
        }
      } catch {
        /* consumer closed while the request was in flight */
      }
    });

    socket.on('pauseConsumer', async (data: any) => {
      if (!peer || peer.closed) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (!consumer || consumer.closed || consumer.kind !== 'video') return;
      const seq = (consumerSeq.get(consumer) ?? 0) + 1;
      consumerSeq.set(consumer, seq);
      try {
        if (!consumer.paused) await consumer.pause();
      } catch {
        /* consumer closed while the request was in flight */
      }
    });

    socket.on('resumeConsumer', async (data: any) => {
      if (!peer || peer.closed) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (!consumer || consumer.closed || consumer.kind !== 'video') return;
      const hasLayers = data?.spatialLayer !== undefined;
      const layers = hasLayers ? parseLayers(data) : null;
      if (hasLayers && !layers) return;
      const seq = (consumerSeq.get(consumer) ?? 0) + 1;
      consumerSeq.set(consumer, seq);
      try {
        if (layers) {
          const lseq = (layerSeq.get(consumer) ?? 0) + 1;
          layerSeq.set(consumer, lseq);
          await consumer.setPreferredLayers(layers);
          if (consumer.closed || consumerSeq.get(consumer) !== seq) return;
          if (layerSeq.get(consumer) === lseq && typeof consumer.setPriority === 'function') {
            await consumer.setPriority(priorityForLayer(consumer, layers.spatialLayer));
          }
          if (consumer.closed || consumerSeq.get(consumer) !== seq) return;
        }
        if (consumer.paused) await consumer.resume();
      } catch {
        /* consumer closed while the request was in flight */
      }
    });

    socket.on('requestConsumerKeyframe', async (data: any) => {
      if (!peer || peer.closed) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (!consumer || consumer.closed || consumer.kind !== 'video' || consumer.paused) return;
      const now = Date.now();
      const prev = lastKeyframeAt.get(consumer) ?? 0;
      if (now - prev < KEYFRAME_MIN_INTERVAL_MS) return;
      lastKeyframeAt.set(consumer, now);
      try {
        await consumer.requestKeyFrame();
      } catch {
        /* consumer closed while the request was in flight */
      }
    });

    // --- Raise hand / speak permission ----------------------------------
    socket.on('raise-hand', () => {
      if (!peer || !roomId) return;
      if (peer.role !== 'guest' || peer.canSpeak || peer.handRaised) return;
      peer.handRaised = true;
      peer.handRaisedAt = Date.now();
      // Only hosts act on a request; everyone else learns the state from peerUpdated.
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) {
        if (other.role === 'host') {
          io.to(other.id).emit('hand-raised', { peerId: peer.id, displayName: peer.displayName });
        }
      }
      announce(peer);
      logger.info(`[room:${roomId}] ${peer.displayName} raised hand`);
    });

    // A guest takes their own hand down; a host can dismiss anyone's request.
    socket.on('lower-hand', (data: any) => {
      if (!peer || !roomId) return;
      const targetId = String(data?.peerId ?? '');
      const own = !targetId || targetId === peer.id;
      const target = own ? peer : canCoordinateSpeak(peer) ? sfu.getRoom(roomId)?.getPeer(targetId) : undefined;
      if (!target || !target.handRaised) return;
      target.handRaised = false;
      target.handRaisedAt = 0;
      if (!own) io.to(target.id).emit('hand-lowered', {});
      announce(target);
    });

    // --- Quick reactions -------------------------------------------------
    // Ephemeral: nothing is stored, the hand queue is not touched, and a
    // connection can only send one reaction per interval.
    const reactions = new ReactionLimiter();
    socket.on('reaction:send', (data: any) => {
      if (!peer || !roomId) return;
      const icon = data?.icon;
      if (!isReactionIcon(icon)) return;
      const now = Date.now();
      if (!reactions.allow(peer.id, now)) return;
      const message = { peerId: peer.id, displayName: peer.displayName, icon, ts: now };
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) {
        io.to(other.id).emit('reaction:show', message);
      }
    });

    // --- Q&A -------------------------------------------------------------
    // Questions stay in memory for the session. Any joined peer may ask one;
    // only a host may mark one answered. Peers still waiting in the lobby are
    // not in the room's peer list, so they never receive the list.
    const broadcastQuestions = (): void => {
      const list = questionStoreFor(roomId ?? '').list();
      for (const other of sfu.getRoom(roomId ?? '')?.listPeers() ?? []) io.to(other.id).emit('questions', list);
    };
    // Questions keep their own, slower interval instead of sharing the
    // reaction limiter, and a refused question is reported back instead of
    // vanishing silently.
    const questionLimiter = new ReactionLimiter(QUESTION_INTERVAL_MS);
    socket.on('question:add', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return;
      if (!questionLimiter.allow(peer.id, Date.now())) return ack?.({ error: 'slow-down' });
      const added = questionStoreFor(roomId).add({ peerId: peer.id, displayName: peer.displayName, text: data?.text });
      if (!added) return ack?.({ error: 'empty' });
      broadcastQuestions();
      ack?.({ ok: true });
    });
    socket.on('question:vote', (data: any) => {
      if (!peer || !roomId) return;
      if (!questionStoreFor(roomId).vote(String(data?.id ?? ''), peer.id)) return;
      broadcastQuestions();
    });
    socket.on('question:answer', (data: any) => {
      if (!peer || !roomId) return;
      if (!questionStoreFor(roomId).setAnswered(String(data?.id ?? ''), Boolean(data?.answered), peer.role)) return;
      broadcastQuestions();
    });

    // --- Quick poll ------------------------------------------------------
    // A host opens and closes; every joined peer gets one ballot that can be
    // changed. Peers waiting in the lobby are not in the peer list.
    const broadcastPoll = (): void => {
      if (!roomId) return;
      const store = pollStoreFor(roomId);
      const poll = store.view();
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) {
        io.to(other.id).emit('poll', { poll, mine: store.myVote(other.id) ?? null });
      }
    };
    socket.on('poll:open', (data: any) => {
      if (!peer || !roomId) return;
      if (pollStoreFor(roomId).open(peer.role, data?.question, data?.options)) broadcastPoll();
    });
    socket.on('poll:vote', (data: any) => {
      if (!peer || !roomId) return;
      if (pollStoreFor(roomId).vote(String(data?.optionId ?? ''), peer.id)) broadcastPoll();
    });
    socket.on('poll:close', () => {
      if (!peer || !roomId) return;
      if (pollStoreFor(roomId).close(peer.role)) broadcastPoll();
    });

    // --- Presenter pointer (RP-38) ---------------------------------------
    // Only a peer who is sharing a screen right now may move the pointer, and
    // the position is a fraction of the content area.
    socket.on('pointer:move', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      if (!pointerAllowed(screenProducers.has(peer.id))) return ack?.({ error: 'not-sharing' });
      const pos = normalizePointer(data);
      if (!pos) return ack?.({ error: 'invalid-input' });
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) {
        if (other.id !== peer.id) io.to(other.id).emit('pointer', { peerId: peer.id, x: pos.x, y: pos.y, active: true });
      }
      ack?.({ ok: true });
    });

    // --- Notes on the shared screen (RP-39) ------------------------------
    // The layer belongs to the screen producer that is being shared: only the
    // peer who is sharing right now may draw or erase, and a new share starts
    // blank. Nothing is written to the source screen — this is an overlay.
    socket.on('annot:get', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const view = annotationStoreFor(roomId).view();
      ack?.({ ok: true, ...view });
    });
    socket.on('annot:draw', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const producerId = screenProducers.get(peer.id);
      if (!producerId) return ack?.({ error: 'not-sharing' });
      const stroke = annotationStoreFor(roomId).draw(producerId, data);
      if (!stroke) return ack?.({ error: 'invalid-input' });
      io.to(roomId).emit('annot', { peerId: peer.id, producerId, strokes: annotationStoreFor(roomId).view().strokes });
      ack?.({ ok: true, id: stroke.id });
    });
    socket.on('annot:erase', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const producerId = screenProducers.get(peer.id);
      if (!producerId) return ack?.({ error: 'not-sharing' });
      if (!annotationStoreFor(roomId).erase(producerId, data?.id)) return ack?.({ error: 'not-found' });
      io.to(roomId).emit('annot', { peerId: peer.id, producerId, strokes: annotationStoreFor(roomId).view().strokes });
      ack?.({ ok: true });
    });
    socket.on('annot:clear', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const producerId = screenProducers.get(peer.id);
      if (!producerId) return ack?.({ error: 'not-sharing' });
      annotationStoreFor(roomId).clear(producerId);
      io.to(roomId).emit('annot', { peerId: peer.id, producerId, strokes: [] });
      ack?.({ ok: true });
    });

    // --- Whiteboard (RP-36) ---------------------------------------------
    // The host draws and clears; everyone joined sees the same board. Each
    // room has its own board store, so another room's strokes never appear.
    const broadcastBoard = (): void => {
      if (!roomId) return;
      const board = boardStoreFor(roomId).view();
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) io.to(other.id).emit('board', board);
    };
    socket.on('board:get', () => {
      if (!peer || !roomId) return;
      io.to(peer.id).emit('board', boardStoreFor(roomId).view());
    });
    socket.on('board:draw', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return;
      if (peer.role !== 'host') return ack?.({ error: 'forbidden' });
      const stroke = boardStoreFor(roomId).draw(data);
      if (!stroke) return ack?.({ error: 'invalid-input' });
      broadcastBoard();
      ack?.({ ok: true, stroke });
    });
    socket.on('board:image', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return;
      if (peer.role !== 'host') return ack?.({ error: 'forbidden' });
      const image = boardStoreFor(roomId).drawImage(data);
      if (!image) return ack?.({ error: 'invalid-input' });
      broadcastBoard();
      ack?.({ ok: true, image: { id: image.id, x: image.x, y: image.y, w: image.w, h: image.h } });
    });
    socket.on('board:clear', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return;
      if (peer.role !== 'host') return ack?.({ error: 'forbidden' });
      boardStoreFor(roomId).clear();
      broadcastBoard();
      ack?.({ ok: true });
    });

    // --- Pinned links (RP-33) -------------------------------------------
    // Only joined peers receive them; the server never requests the address.
    const broadcastLinks = (): void => {
      if (!roomId) return;
      const links = store.data.meetings[roomId]?.links ?? [];
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) io.to(other.id).emit('links', { links });
    };
    socket.on('links:get', () => {
      if (!peer || !roomId) return;
      io.to(peer.id).emit('links', { links: store.data.meetings[roomId]?.links ?? [] });
    });
    socket.on('links:set', (data: any, ack?: Ack) => {
      if (!peer || !roomId || peer.role !== 'host') return ack?.({ error: 'forbidden' });
      const links = normalizeLinks(data?.links);
      if (!links) return ack?.({ error: 'invalid-input' });
      const meeting = store.data.meetings[roomId];
      if (!meeting) return ack?.({ error: 'not-found' });
      meeting.links = links;
      store.save();
      broadcastLinks();
      ack?.({ ok: true, links });
    });

    // --- Agenda (RP-31) --------------------------------------------------
    // Only the host edits it. The running item is derived from the room's own
    // elapsed time, so nothing here starts, pauses or stops the clock.
    const broadcastAgenda = (): void => {
      if (!roomId) return;
      const items = store.data.meetings[roomId]?.agenda ?? [];
      const elapsedMs = memberStatus(roomId).elapsed;
      for (const other of sfu.getRoom(roomId)?.listPeers() ?? []) {
        io.to(other.id).emit('agenda', { items, elapsedMs });
      }
    };
    socket.on('agenda:get', () => {
      if (!peer || !roomId) return;
      io.to(peer.id).emit('agenda', { items: store.data.meetings[roomId]?.agenda ?? [], elapsedMs: memberStatus(roomId).elapsed });
    });
    socket.on('agenda:set', (data: any, ack?: Ack) => {
      if (!peer || !roomId || peer.role !== 'host') return ack?.({ error: 'forbidden' });
      const items = normalizeAgenda(data?.items);
      if (!items) return ack?.({ error: 'invalid-input' });
      const meeting = store.data.meetings[roomId];
      if (!meeting) return ack?.({ error: 'not-found' });
      meeting.agenda = items;
      store.save();
      broadcastAgenda();
      ack?.({ ok: true, items });
    });

    socket.on('approve-speak', (data: any) => {
      if (!peer || !roomId) return;
      if (!canCoordinateSpeak(peer)) return; // hosts and their assistants may approve
      const room = sfu.getRoom(roomId);
      const target = room?.getPeer(String(data?.peerId ?? ''));
      if (!target || target.role !== 'guest' || target.canSpeak || onBreak()) return;
      target.canSpeak = true;
      target.handRaised = false;
      target.handRaisedAt = 0;
      io.to(target.id).emit('speak-approved', {});
      announce(target);
      logger.info(`[room:${roomId}] ${peer.displayName} approved ${target.displayName} to speak`);
    });

    const finishSpeaking = (target: Peer, voluntary: boolean): void => {
      if (target.role !== 'guest' || !target.canSpeak) return;
      target.speakEpoch++;
      target.clearShare();
      target.canSpeak = false;
      target.handRaised = false;
      target.handRaisedAt = 0;
      for (const p of [...target.producers.values()]) {
        try {
          p.close();
        } catch {
          /* noop */
        }
      }
      target.lastAudioActiveAt = 0;
      roomTranscripts.dropPeer(target.id);
      if (roomId) io.to(roomId).emit('caption:partial', { peerId: target.id, displayName: target.displayName, lang: '', text: '', ts: Date.now() });
      io.to(target.id).emit('speak-revoked', { voluntary });
      announce(target);
    };

    socket.on('finish-speaking', () => {
      if (peer && roomId) finishSpeaking(peer, true);
    });

    socket.on('revoke-speak', (data: any) => {
      if (!peer || !canCoordinateSpeak(peer) || !roomId) return;
      const target = sfu.getRoom(roomId)?.getPeer(String(data?.peerId ?? ''));
      if (target) finishSpeaking(target, false);
    });

    // Speaking enables mic/camera only. Each share requires a fresh host decision.
    socket.on('request-share', () => {
      if (!roomId || peer?.role !== 'guest' || !peer.canSpeak || peer.shareId || onBreak()) return;
      peer.shareId = randomUUID();
      announce(peer);
    });

    socket.on('approve-share', (data: any) => {
      if (!roomId || peer?.role !== 'host' || onBreak()) return;
      const target = sfu.getRoom(roomId)?.getPeer(data?.peerId);
      if (target?.role !== 'guest' || !target.canSpeak || !target.shareId ||
          target.shareId !== data?.shareId || target.shareApproved) return;
      target.shareApproved = true;
      announce(target);
    });

    // Guest withdrawal, host decline and host stop all invalidate the same request.
    socket.on('stop-share', (data: any) => {
      if (!peer || !roomId) return;
      const target = peer.role === 'host' ? sfu.getRoom(roomId)?.getPeer(data?.peerId) : peer;
      if (target?.role !== 'guest' || !target.shareId || target.shareId !== data?.shareId) return;
      if (peer.role === 'host') io.to(target.id).emit('share-revoked', { approved: target.shareApproved });
      target.clearShare();
      target.screenProducer?.close();
      announce(target);
    });

    // End this guest connection, not the meeting or the shared invitation.
    socket.on('participant:remove', (data: unknown, ack: Ack) => {
      const room = roomId && sfu.getRoom(roomId);
      if (!room || peer?.role !== 'host' || !session?.active() || room.getPeer(socket.id) !== peer) {
        return ackErr(ack, 'forbidden');
      }
      const id = data && typeof data === 'object' && 'peerId' in data ? data.peerId : null;
      const target = typeof id === 'string' ? room.getPeer(id) : undefined;
      if (target?.role !== 'guest' || target.closed) return ackErr(ack, 'not-guest');
      const guest = io.of('/').sockets.get(target.id);
      if (!guest?.connected || !guest.rooms.has(room.id)) return ackErr(ack, 'not-guest');
      guest.emit('participant:removed');
      guest.disconnect(true); // onLeave closes transports and broadcasts peerLeft
      ack?.({ ok: true });
    });

    socket.on('chat', (data: any) => {
      if (!roomId || !peer) return;
      const text = String(data?.text ?? '').trim().slice(0, config.maxChatLength);
      if (!text) return;
      const message: ChatMessage = {
        peerId: peer.id,
        displayName: peer.displayName,
        text,
        ts: Date.now(),
      };
      sfu.getRoom(roomId)?.addChat(message);
    });

    // --- Breakout groups (RP-40) -----------------------------------------
    // A group is a separate SFU Room with its own id, so nothing (media, chat,
    // roster, panels) can cross. The host stays in the main room and only
    // invites; a guest moves after confirming and can come back at any time.
    const groupGuard = (): string | null => {
      if (!peer || !roomId || !mainRoomId) return 'not-joined';
      const rec = Object.values(store.data.rooms).find((r) => r.roomId === mainRoomId);
      const shield = shields.get(mainRoomId)?.state();
      return groupsBlock({
        e2ee: rec?.e2ee !== undefined,
        protectedRoom: shield?.active === true,
        recording: recorders.has(mainRoomId),
        onBreak: onBreak(),
      });
    };

    const movePeerTo = async (targetId: string): Promise<void> => {
      if (!peer || !roomId) return;
      const from = roomId;
      const name = peer.displayName;
      const role = peer.role;
      const email = peer.email;
      const canSpeak = peer.canSpeak;
      sfu.getRoom(from)?.removePeer(peer.id);
      void socket.leave(from);
      io.to(from).emit('peerLeft', peer.id);
      const target = await sfu.getOrCreateRoom(targetId);
      bindRoom(target);
      const fresh = new Peer(socket.id, name, role, email);
      fresh.canSpeak = canSpeak;
      target.addPeer(fresh);
      peer = fresh;
      roomId = targetId;
      socket.join(targetId);
      socket.to(targetId).emit('peerJoined', peer.publicInfo());
    };

    const roomSnapshot = () => {
      const room = sfu.getRoom(roomId ?? '');
      return {
        routerRtpCapabilities: room?.router.rtpCapabilities,
        selfId: peer?.id,
        canSpeak: peer?.canSpeak,
        peers: room?.listPeers().map((p) => p.publicInfo()) ?? [],
        ...(room?.speakerState ?? {}),
      };
    };

    socket.on('groups:list', (_data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host') return ack?.({ error: 'forbidden' });
      ack?.({ ok: true, groups: groupRegistryFor(mainRoomId).list(), block: groupGuard() });
    });

    socket.on('groups:create', async (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host') return ack?.({ error: 'forbidden' });
      const block = groupGuard();
      if (block) return ack?.({ error: block });
      const registry = groupRegistryFor(mainRoomId);
      const group = registry.create(typeof data?.name === 'string' ? data.name : undefined);
      if (!group) return ack?.({ error: 'groups-full' });
      try {
        const room = await sfu.getOrCreateRoom(group.id);
        bindRoom(room);
      } catch (err) {
        registry.close(group.id);
        logger.error('group room failed:', (err as Error).message);
        return ack?.({ error: 'internal-error' });
      }
      ack?.({ ok: true, group, groups: registry.list() });
    });

    socket.on('groups:move', (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId || !roomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' });
      const block = groupGuard();
      if (block) return ack?.({ error: block });
      const registry = groupRegistryFor(mainRoomId);
      const groupId = typeof data?.groupId === 'string' ? data.groupId : '';
      const group = registry.list().find((g) => g.id === groupId);
      if (!group) return ack?.({ error: 'group-not-found' });
      const target = sfu.getRoom(mainRoomId)?.getPeer(String(data?.peerId ?? ''));
      if (!target || target.role !== 'guest') return ack?.({ error: 'guest-not-found' });
      if (!target.canSpeak) return ack?.({ error: 'not-eligible' });
      if (!registry.invite(groupId, target.id)) return ack?.({ error: 'already-there' });
      io.to(target.id).emit('group:invite', { groupId, name: group.name });
      ack?.({ ok: true });
    });

    socket.on('group:join', async (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      if (isGroupRoom(roomId ?? '')) return ack?.({ error: 'already-in-group' });
      const registry = groupRegistryFor(mainRoomId);
      const groupId = typeof data?.groupId === 'string' ? data.groupId : '';
      if (registry.pendingInvite(peer.id) !== groupId) return ack?.({ error: 'not-invited' });
      if (!registry.accept(peer.id)) return ack?.({ error: 'not-invited' });
      try {
        await movePeerTo(groupId);
      } catch (err) {
        logger.error('group move failed:', (err as Error).message);
        return ack?.({ error: 'internal-error' });
      }
      const group = registry.list().find((g) => g.id === groupId);
      ack?.({ ok: true, group: { id: groupId, name: group?.name ?? '' }, ...roomSnapshot() });
    });

    socket.on('group:decline', (_data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      groupRegistryFor(mainRoomId).decline(peer.id);
      ack?.({ ok: true });
    });

    socket.on('group:leave', async (_data: any, ack?: Ack) => {
      if (!peer || !mainRoomId || !roomId) return ack?.({ error: 'not-joined' });
      if (!isGroupRoom(roomId)) return ack?.({ error: 'not-in-group' });
      const home = mainRoomId;
      const mainRoom = sfu.getRoom(home);
      if (!mainRoom) return ack?.({ error: 'room-closed' });
      groupRegistryFor(home).leave(peer.id);
      try {
        await movePeerTo(home);
      } catch (err) {
        logger.error('group return failed:', (err as Error).message);
        return ack?.({ error: 'internal-error' });
      }
      ack?.({ ok: true, group: null, ...roomSnapshot() });
    });

    // RP-41: an even split with a preview. Nothing moves until the host
    // applies; only guests who may speak are ever put in the plan.
    const groupCandidates = (): Candidate[] => {
      const room = sfu.getRoom(mainRoomId ?? '');
      return (room?.listPeers() ?? []).map((p) => ({ id: p.id, name: p.displayName, canSpeak: p.canSpeak, role: p.role }));
    };

    socket.on('groups:auto', (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' });
      const block = groupGuard();
      if (block) return ack?.({ error: block });
      const list = groupCandidates();
      const plan = distribute(list, Number(data?.count));
      ack?.({ ok: true, plan, verified: verifyPlan(list, plan).ok });
    });

    socket.on('groups:apply', async (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' });
      const block = groupGuard();
      if (block) return ack?.({ error: block });
      const registry = groupRegistryFor(mainRoomId);
      const wanted = Math.max(1, Math.min(8, Math.floor(Number(data?.count) || 0)));
      let groups = registry.list();
      while (groups.length < wanted) {
        const created = registry.create();
        if (!created) break;
        try {
          bindRoom(await sfu.getOrCreateRoom(created.id));
        } catch (err) {
          registry.close(created.id);
          logger.error('group room failed:', (err as Error).message);
          break;
        }
        groups = registry.list();
      }
      const list = groupCandidates();
      const plan = distribute(list, Math.min(wanted, groups.length));
      if (!verifyPlan(list, plan).ok) return ack?.({ error: 'invalid-plan' });
      const invited: { id: string; name: string; groupId: string }[] = [];
      plan.groups.forEach((slot, i) => {
        const group = groups[i];
        if (!group) return;
        for (const member of slot.members) {
          if (!registry.invite(group.id, member.id)) continue;
          io.to(member.id).emit('group:invite', { groupId: group.id, name: group.name });
          invited.push({ id: member.id, name: member.name, groupId: group.id });
        }
      });
      ack?.({ ok: true, plan, invited, groups: registry.list() });
    });

    // RP-42: a return timer. The host picks how long the groups have; the group
    // is warned before the end and everyone is sent home when it runs out.
    socket.on('groups:timer', (data: any, ack?: Ack) => {
      if (!peer || !mainRoomId || !roomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' });
      const block = groupGuard();
      if (block) return ack?.({ error: block });
      const mainId = mainRoomId;
      clearGroupTimer(mainId);
      const plan = planTimer(Number(data?.seconds), Date.now());
      if (!plan) {
        broadcastGroupTimer(mainId, null);
        return ack?.({ ok: true, timer: null });
      }
      const handles: NodeJS.Timeout[] = [];
      for (const w of plan.warnings) {
        handles.push(setTimeout(() => {
          for (const id of groupMemberIds(mainId)) io.to(id).emit('group:warning', { secondsLeft: w });
        }, Math.max(0, plan.endsAt - w * 1000 - Date.now())).unref());
      }
      handles.push(setTimeout(() => {
        groupTimers.delete(mainId);
        for (const { groupId, members } of groupRegistryFor(mainId).closeAll()) {
          for (const memberId of members) io.sockets.sockets.get(memberId)?.emit('group:closed', { reason: 'timer' });
          setTimeout(() => { try { sfu.getRoom(groupId)?.close(); } catch { /* noop */ } }, 20_000).unref();
        }
        broadcastGroupTimer(mainId, null);
      }, Math.max(0, plan.endsAt - Date.now())).unref());
      groupTimers.set(mainId, { endsAt: plan.endsAt, handles });
      const payload = { endsAt: plan.endsAt, secondsLeft: remainingSeconds(plan.endsAt, Date.now()) };
      broadcastGroupTimer(mainId, payload);
      ack?.({ ok: true, timer: payload });
    });

    socket.on('groups:end', async (_data: any, ack?: Ack) => {
      if (!peer || !mainRoomId || !roomId) return ack?.({ error: 'not-joined' });
      if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' });
      clearGroupTimer(mainRoomId, true);
      const registry = groupRegistryFor(mainRoomId);
      for (const { groupId, members } of registry.closeAll()) {
        for (const memberId of members) {
          const target = io.sockets.sockets.get(memberId);
          target?.emit('group:closed');
        }
        setTimeout(() => { try { sfu.getRoom(groupId)?.close(); } catch { /* noop */ } }, 20_000).unref();
      }
      ack?.({ ok: true });
    });

    // RP-47: live captions. Off unless the administrator enabled AI and this
    // speaker has agreed for this session; the consent check happens before any
    // audio is handed to the provider, and stopping aborts what is in flight.
    const captionSessionFor = (id: string): CaptionSession | null => {
      const existing = captionSessions.get(id);
      if (existing) return existing;
      let settings;
      try { settings = readAI(); } catch { return null; }
      if (!captionsAvailable(settings)) return null;
      const created = new CaptionSession(captionProviderFor(settings), undefined, openaiCaptionTranslator(settings));
      captionSessions.set(id, created);
      return created;
    };

    socket.on('caption:start', (_data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const session = captionSessionFor(roomId);
      if (!session) return ack?.({ error: 'disabled' });
      session.grant(peer.id);
      io.to(roomId).emit('caption:state', { peerId: peer.id, name: peer.displayName, on: true });
      ack?.({ ok: true, language: CAPTION_LANGUAGE });
    });

    socket.on('caption:stop', (_data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const session = captionSessions.get(roomId);
      session?.revoke(peer.id);
      io.to(roomId).emit('caption:state', { peerId: peer.id, name: peer.displayName, on: false });
      if (session && !session.active) captionSessions.delete(roomId);
      ack?.({ ok: true });
    });

    socket.on('caption:chunk', async (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const session = captionSessions.get(roomId);
      if (!session || !session.has(peer.id)) return ack?.({ error: 'no-consent' });
      if (typeof data?.audio !== 'string' || !data.audio) return ack?.({ error: 'empty' });
      const audio = Buffer.from(data.audio, 'base64');
      const result = await session.chunk(peer.id, audio, String(data?.mime ?? 'audio/webm'));
      if (!result.ok) return ack?.({ error: result.reason });
      // RP-48: the source caption is sent first and on its own; a translation
      // is an extra line that may fail without taking the source with it.
      io.to(roomId).emit('caption:text', { peerId: peer.id, name: peer.displayName, text: result.text, lang: CAPTION_LANGUAGE });
      if (session.translating) {
        const translated = await session.translateFor(peer.id, result.text);
        if (translated.ok) io.to(roomId).emit('caption:translation', { peerId: peer.id, name: peer.displayName, text: translated.text, lang: session.translating });
        else io.to(roomId).emit('caption:translation-failed', { peerId: peer.id, lang: session.translating });
      }
      ack?.({ ok: true });
    });

    socket.on('caption:translate', (data: any, ack?: Ack) => {
      if (!peer || !roomId) return ack?.({ error: 'not-joined' });
      const session = captionSessions.get(roomId);
      if (!session || !session.has(peer.id)) return ack?.({ error: 'no-consent' });
      const target = data?.lang === 'en' ? 'en' : null;
      session.setTranslate(target);
      io.to(roomId).emit('caption:translate', { peerId: peer.id, name: peer.displayName, lang: target });
      ack?.({ ok: true, lang: target });
    });

    const isE2ee = () => !!(roomId && store.data.rooms[store.data.meetings[roomId]?.inviteCode]?.e2ee);

    socket.on('caption:partial', (data: any) => {
      if (!roomId || !peer || isE2ee() || onBreak() || !peer.mayEmitCaption()) return;
      const lang = data?.lang;
      if (!validCaptionLang(lang)) return;
      const text = sanitizeCaptionText(data?.text, MAX_PARTIAL_CHARS);
      if (text && !roomTranscripts.allowPartial(peer.id)) return;
      io.to(roomId).emit('caption:partial', {
        peerId: peer.id,
        displayName: peer.displayName,
        lang,
        text,
        ts: Date.now(),
      });
    });

    socket.on('caption:commit', (data: any) => {
      if (!roomId || !peer || isE2ee() || onBreak() || !peer.mayEmitCaption()) return;
      const lang = data?.lang;
      if (!validCaptionLang(lang)) return;
      const text = sanitizeCaptionText(data?.text, MAX_COMMIT_CHARS);
      if (!text || !roomTranscripts.allowCommit(peer.id)) return;
      const ts = Date.now();
      const entry = roomTranscripts.appendCommit(roomId, {
        peerId: peer.id,
        displayName: peer.displayName,
        lang,
        text,
        ts,
        startSec: typeof data?.startSec === 'number' && data.startSec >= 0 ? data.startSec : undefined,
        endSec: typeof data?.endSec === 'number' && data.endSec >= 0 ? data.endSec : undefined,
      });
      io.to(roomId).emit('caption:commit', entry);
      io.to(roomId).emit('caption:partial', {
        peerId: peer.id,
        displayName: peer.displayName,
        lang,
        text: '',
        ts,
      });
    });

    const onLeave = (): void => {
      generation++;
      allocations.clear();
      discardCaptcha(socket);
      cancelWaiting?.();
      unwatch?.();
      unwatch = undefined;
      if (roomId && peer) {
        const room = sfu.getRoom(roomId);
        if (peer.role === 'host') setRecording(roomId, peer.id, null);
        roomTranscripts.dropPeer(peer.id);
        io.to(roomId).emit('caption:partial', { peerId: peer.id, displayName: peer.displayName, lang: '', text: '', ts: Date.now() });
        room?.removePeer(peer.id);
        void socket.leave(roomId);
        if (peer.role === 'host' && room && !room.listPeers().some(p => p.role === 'host')) {
          try { stop(roomId); io.to(roomId).emit('meeting:state',memberStatus(roomId)); }
          catch (e) { logger.error('Clock stop failed', e); }
        }
        io.to(roomId).emit('peerLeft', peer.id);
        const home = mainRoomId ?? roomId;
        if (isGroupRoom(roomId) && home !== roomId) {
          // RP-40: leaving a group is not leaving the meeting.
          groupRegistryFor(home).forget(peer.id);
          captionSessions.get(home)?.revoke(peer.id);
        }
        logMeetingEvent(home, 'left', peer.displayName);
        closeAttendance(home, peer.id, Date.now());
        logger.info(`[room:${roomId}] ${peer.role} ${peer.id} left`);
      }
      roomId = null;
      peer = null;
    };

    socket.on('leave', () => { onLeave(); trackIdle(); });
    socket.on('disconnect', () => {
      onLeave();
      if (socket.conn?.readyState === 'open') arm(socket.request, () => socket.conn.close(true));
      else disarm(socket.request);
    });
  });

  return io;
}