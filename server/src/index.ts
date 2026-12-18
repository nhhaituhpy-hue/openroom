import http from 'node:http';
import { SfuManager } from './sfu/SfuManager.js';
import { createSignalingServer } from './signaling/signalingServer.js';
import { handleApi } from './httpApi.js';
import { config } from './config.js';
import { logger } from './logger.js';

async function main(): Promise<void> {
  const sfu = new SfuManager();
  await sfu.init();

  const httpServer = http.createServer(async (req, res) => {
    const url = req.url || '/';

    if (url.startsWith('/api/')) {
      try {
        if (await handleApi(req, res, sfu)) return;
      } catch (err) {
        logger.error('api error:', (err as Error).message);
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