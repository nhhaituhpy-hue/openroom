import type http from 'node:http';
import { Server } from 'socket.io';
import type * as mediasoup from 'mediasoup';
import { SfuManager } from '../sfu/SfuManager.js';
import { Room } from '../sfu/Room.js';
import { Peer } from '../sfu/Peer.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { store } from '../store.js';
import { validateSession } from '../auth.js';
import { logMeetingEvent, touchMeetingPeak } from '../sessions.js';
import type { ChatMessage, PeerRole } from '../types.js';

const ROOM_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

type Ack = ((resp: unknown) => void) | undefined;

/**
 * socket.io signaling. Maps each socket to one Peer (peer.id === socket.id).
 *
 * Access model:
 *   - host/admin (authenticated) → `join` with { roomId, token } → can speak
 *     immediately and manage the room (approve/revoke guests).
 *   - guest → `join` with { inviteCode } → listen-only; must raise hand and be
 *     approved before producing audio/video.
 */
export function createSignalingServer(httpServer: http.Server, sfu: SfuManager): Server {
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    transports: ['websocket', 'polling'],
    maxHttpBufferSize: 4e6,
  });

  const boundRooms = new Set<string>();

  function bindRoom(room: Room): void {
    if (boundRooms.has(room.id)) return;
    boundRooms.add(room.id);

    room.on('consumer:new', (peer: Peer, consumer, producer, ownerId: string) => {
      io.to(peer.id).emit('newConsumer', {
        consumerId: consumer.id,
        producerId: producer.id,
        kind: consumer.kind,
        rtpParameters: consumer.rtpParameters,
        peerId: ownerId,
        appData: producer.appData,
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
    });
    room.on('peers:updated', () => {
      io.to(room.id).emit('peersUpdated', room.listPeers().map((p) => p.publicInfo()));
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
    room.on('closed', () => boundRooms.delete(room.id));
  }

  io.on('connection', (socket) => {
    let roomId: string | null = null;
    let peer: Peer | null = null;

    const ackErr = (ack: Ack, error: string): void => ack?.({ error });

    const broadcastPeers = (): void => {
      if (!roomId) return;
      const room = sfu.getRoom(roomId);
      if (room) io.to(roomId).emit('peersUpdated', room.listPeers().map((p) => p.publicInfo()));
    };

    socket.on('join', async (data: any, ack: Ack) => {
      try {
        const displayName = String(data?.displayName ?? '')
          .trim()
          .slice(0, config.maxDisplayNameLength);
        if (!displayName) return ackErr(ack, 'missing-display-name');

        const role: PeerRole = data?.role === 'host' ? 'host' : 'guest';
        let targetRoomId: string | null = null;
        let email = '';

        if (role === 'host') {
          const session = validateSession(data?.token);
          if (!session) return ackErr(ack, 'unauthorized');
          const rawRoomId = String(data?.roomId ?? '').trim();
          if (!ROOM_ID_RE.test(rawRoomId)) return ackErr(ack, 'invalid-room-id');
          const rec = Object.values(store.data.rooms).find((r) => r.roomId === rawRoomId);
          if (!rec) return ackErr(ack, 'room-not-found');
          if (session.role !== 'admin' && rec.hostEmail !== session.email)
            return ackErr(ack, 'forbidden');
          targetRoomId = rawRoomId;
          email = session.email;
        } else {
          const inviteCode = String(data?.inviteCode ?? '').trim().toUpperCase();
          const rec = store.data.rooms[inviteCode];
          if (!rec) return ackErr(ack, 'invalid-invite');
          targetRoomId = rec.roomId;
        }

        const room = await sfu.getOrCreateRoom(targetRoomId!);
        if (room.peerCount >= config.maxPeersPerRoom) return ackErr(ack, 'room-full');

        bindRoom(room);

        peer = new Peer(socket.id, displayName, role, email);
        roomId = targetRoomId;
        room.addPeer(peer);
        await socket.join(targetRoomId!);
        logMeetingEvent(targetRoomId!, 'joined', displayName);
        touchMeetingPeak(targetRoomId!, room.peerCount);

        ack?.({
          ok: true,
          selfId: peer.id,
          role,
          canSpeak: peer.canSpeak,
          peers: room.listPeers().map((p) => p.publicInfo()),
          routerRtpCapabilities: room.router.rtpCapabilities,
          forwardPolicy: config.forwardPolicy,
          activeSpeakerVideoCount: config.activeSpeakerVideoCount,
        });

        socket.to(targetRoomId!).emit('peerJoined', peer.publicInfo());
        logger.info(
          `[room:${targetRoomId}] ${role} ${peer.id} joined as "${displayName}" (${room.peerCount} total)`,
        );
      } catch (err) {
        logger.error('join failed:', (err as Error).message);
        ackErr(ack, 'internal-error');
      }
    });

    socket.on('createTransport', async (data: any, ack: Ack) => {
      if (!peer || !roomId) return ackErr(ack, 'not-joined');
      const direction = data?.direction;
      if (direction !== 'send' && direction !== 'recv') return ackErr(ack, 'invalid-direction');
      const room = sfu.getRoom(roomId);
      if (!room) return ackErr(ack, 'room-not-found');
      try {
        if (direction === 'recv') {
          peer.rtpCapabilities = data?.rtpCapabilities as mediasoup.types.RtpCapabilities;
        }
        const transport = await room.createTransport(peer, direction);
        ack?.({
          ok: true,
          id: transport.id,
          iceParameters: transport.iceParameters,
          iceCandidates: transport.iceCandidates,
          dtlsParameters: transport.dtlsParameters,
          sctpParameters: transport.sctpParameters,
        });
      } catch (err) {
        ackErr(ack, (err as Error).message);
      }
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
      // Guests may only produce after being approved to speak.
      if (peer.role === 'guest' && !peer.canSpeak) return ackErr(ack, 'not-authorized');
      const room = sfu.getRoom(roomId);
      if (!room) return ackErr(ack, 'room-not-found');
      const kind = data?.kind;
      if (kind !== 'audio' && kind !== 'video') return ackErr(ack, 'invalid-kind');
      try {
        const producer = await room.produce(
          peer,
          data?.transportId,
          kind,
          data?.rtpParameters,
          data?.appData ?? {},
        );
        ack?.({ ok: true, id: producer.id });
      } catch (err) {
        ackErr(ack, (err as Error).message);
      }
    });

    socket.on('pauseProducer', async (data: any, ack: Ack) => {
      if (!peer) return ackErr(ack, 'not-joined');
      const producer = peer.producers.get(data?.producerId);
      if (!producer) return ackErr(ack, 'producer-not-found');
      await producer.pause();
      ack?.({ ok: true });
    });

    socket.on('resumeProducer', async (data: any, ack: Ack) => {
      if (!peer) return ackErr(ack, 'not-joined');
      const producer = peer.producers.get(data?.producerId);
      if (!producer) return ackErr(ack, 'producer-not-found');
      await producer.resume();
      ack?.({ ok: true });
    });

    socket.on('closeProducer', (data: any) => {
      if (!peer) return;
      const producer = peer.producers.get(data?.producerId);
      if (producer) producer.close();
    });

    socket.on('setPreferredLayers', async (data: any) => {
      if (!peer) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (!consumer) return;
      await consumer.setPreferredLayers({
        spatialLayer: data?.spatialLayer,
        temporalLayer: data?.temporalLayer,
      });
    });

    socket.on('requestConsumerKeyframe', async (data: any) => {
      if (!peer) return;
      const consumer = peer.consumers.get(data?.consumerId);
      if (consumer) await consumer.requestKeyFrame();
    });

    // --- Raise hand / speak permission ----------------------------------
    socket.on('raise-hand', () => {
      if (!peer || !roomId) return;
      if (peer.role !== 'guest' || peer.canSpeak || peer.handRaised) return;
      peer.handRaised = true;
      io.to(roomId).emit('hand-raised', { peerId: peer.id, displayName: peer.displayName });
      broadcastPeers();
      logger.info(`[room:${roomId}] ${peer.displayName} raised hand`);
    });

    socket.on('approve-speak', (data: any) => {
      if (!peer || !roomId) return;
      if (peer.role !== 'host') return; // only hosts/admin can approve
      const room = sfu.getRoom(roomId);
      const target = room?.getPeer(String(data?.peerId ?? ''));
      if (!target || target.role !== 'guest') return;
      target.canSpeak = true;
      target.handRaised = false;
      io.to(target.id).emit('speak-approved', {});
      broadcastPeers();
      logger.info(`[room:${roomId}] ${peer.displayName} approved ${target.displayName} to speak`);
    });

    socket.on('revoke-speak', (data: any) => {
      if (!peer || !roomId) return;
      if (peer.role !== 'host') return;
      const room = sfu.getRoom(roomId);
      const target = room?.getPeer(String(data?.peerId ?? ''));
      if (!target) return;
      target.canSpeak = false;
      target.handRaised = false;
      for (const p of [...target.producers.values()]) {
        try {
          p.close();
        } catch {
          /* noop */
        }
      }
      io.to(target.id).emit('speak-revoked', {});
      broadcastPeers();
      logger.info(`[room:${roomId}] ${peer.displayName} revoked ${target.displayName}'s mic`);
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

    const onLeave = (): void => {
      if (roomId && peer) {
        const room = sfu.getRoom(roomId);
        room?.removePeer(peer.id);
        io.to(roomId).emit('peerLeft', peer.id);
        logMeetingEvent(roomId, 'left', peer.displayName);
        logger.info(`[room:${roomId}] ${peer.role} ${peer.id} left`);
      }
      roomId = null;
      peer = null;
    };

    socket.on('leave', onLeave);
    socket.on('disconnect', onLeave);
  });

  return io;
}