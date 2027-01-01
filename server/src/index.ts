import http from 'node:http';
import {checkpoint, recover} from './sessions.js';
import { store } from './store.js';
import { runReminders } from './reminderJob.js';
import { pruneAuth } from './auth.js';
import { SfuManager } from './sfu/SfuManager.js';
import { createSignalingServer } from './signaling/signalingServer.js';
import { handleApi, startRecordingWorker } from './httpApi.js';
import { config } from './config.js';
import { logger } from './logger.js';
import { startUsageSampler } from './usageSampler.js';

async function main(): Promise<void> {
  const sfu = new SfuManager();
  await sfu.init();
  recover();
  store.retain();
  void startRecordingWorker();
  startUsageSampler(sfu);
  setInterval(() => {
    try { checkpoint(); } catch (e) { logger.error('Clock checkpoint failed', e); }
  }, 30_000).unref();
  setInterval(() => {
    try { pruneAuth(); store.retain(); } catch (e) { logger.error('Prune failed', e); }
  }, 3600_000).unref();
  setInterval(() => {
    void runReminders().catch((e) => logger.error('Reminder pass failed', e));
  }, 30_000).unref();
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal, () => {
    checkpoint(true);
    process.exit(0);
  });

  const httpServer = http.createServer(async (req, res) => {
    const url = req.url || '/';

    if (url.startsWith('/api/') || url === '/mcp' || url.startsWith('/mcp?')) {
      try {
        if (await handleApi(req, res, sfu)) return;
      } catch {
        logger.error('API request failed');
        if (res.headersSent || res.destroyed) { res.destroy(); return; }
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal-error' }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not-found' }));
      return;
    }

    if (url === '/health' || url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          workers: sfu.workers.length,
          rooms: sfu.roomCount,
          maxPeersPerRoom: config.maxPeersPerRoom,
          forwardPolicy: config.forwardPolicy,
        }),
      );
      return;
    }
    if (url === '/debug') {
      const rooms = [];
      for (const room of sfu.listRooms()) rooms.push(await room.dump());
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(rooms));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('OpenRoom signaling server. See https://github.com/nhhaituhpy-hue/openroom');
  });

  createSignalingServer(httpServer, sfu);

  httpServer.listen(config.port, config.host, () => {
    logger.info(`OpenRoom listening on http://${config.host}:${config.port}`);
    logger.info(
      `workers=${sfu.workers.length} forwardPolicy=${config.forwardPolicy} ` +
        `maxPeersPerRoom=${config.maxPeersPerRoom} rtcPorts=${config.rtcMinPort}-${config.rtcMaxPort}`,
    );
  });
}

main().catch((err) => {
  logger.error('fatal startup error:', err);
  process.exit(1);
});