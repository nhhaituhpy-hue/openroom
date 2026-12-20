import { isIP, isIPv4 } from 'node:net';
import { createHmac, randomBytes } from 'node:crypto';

type IceServer = { urls: string[]; username?: string; credential?: string };
type TransportIce = { iceServers?: IceServer[]; turnRefreshMs?: number };

function validEndpoint(url: string, stun: boolean): boolean {
  const match = /^(turns?|stun):([a-z0-9.-]+|\[[a-f0-9:]+\])(?::([1-9]\d{0,4}))?(?:\?transport=(udp|tcp))?$/i.exec(url);
  if (!match) return false;
  const [, scheme, host, port, transport] = match.map(part => part?.toLowerCase());
  if ((scheme === 'stun') !== stun || (stun && transport) || (scheme === 'turns' && transport === 'udp')) return false;
  if (Number(port) > 65535) return false;
  if (host.startsWith('[')) return isIP(host.slice(1, -1)) === 6;
  if (/^[\d.]+$/.test(host)) return isIPv4(host);
  return host.length <= 253 && host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function iceConfig(env: NodeJS.ProcessEnv) {
  const iceTransportPolicy = env.ICE_TRANSPORT_POLICY || 'all';
  const secret = env.TURN_SHARED_SECRET;
  const stun = !!env.STUN_URLS;
  const urls = (env.TURN_URLS || env.STUN_URLS)?.split(',').map(url => url.trim());
  const { TURN_USERNAME: username, TURN_CREDENTIAL: credential } = env;
  if (iceTransportPolicy !== 'all' && iceTransportPolicy !== 'relay') throw new Error('Invalid ICE_TRANSPORT_POLICY');
  if (stun && (env.TURN_URLS || secret || iceTransportPolicy === 'relay')) throw new Error('Conflicting STUN_URLS');
  if (urls?.some(url => !validEndpoint(url, stun))) throw new Error('Invalid TURN_URLS or STUN_URLS');
  if (!secret) {
    if (env.TURN_TTL_SECONDS || (iceTransportPolicy === 'relay' && !urls)) throw new Error('Missing TURN configuration');
    if (env.TURN_URLS ? !username?.trim() || !credential?.trim() : username || credential) {
      throw new Error('Incomplete static TURN configuration');
    }
    const iceServers = urls && [{ urls, username, credential }];
    return { iceTransportPolicy, transportIce: (_transport: object): TransportIce => ({ iceServers }) };
  }

  if (username || credential || !/^[a-fA-F0-9]{64}$/.test(secret)) throw new Error('Invalid or conflicting TURN_SHARED_SECRET');
  if (!urls) {
    for (const ip of [env.ANNOUNCED_IP, env.TURN_LISTEN_IP || env.ANNOUNCED_IP]) {
      if (!ip || !isIPv4(ip) || /^(0|127)\./.test(ip) || Number(ip.split('.')[0]) >= 224) {
        throw new Error('Bundled TURN requires unicast IPv4 addresses');
      }
    }
    const min = env.RTC_MIN_PORT ?? '40000';
    const max = env.RTC_MAX_PORT ?? '49999';
    if (![min, max].every(p => /^[1-9]\d{0,4}$/.test(p) && Number(p) <= 65535) ||
        Number(min) > Number(max) || (Number(min) <= 3478 && Number(max) >= 3478) ||
        (Number(min) <= 50255 && Number(max) >= 50000)) {
      throw new Error('Invalid RTC ports or overlap with bundled TURN');
    }
  }
  const endpoints = urls ?? ['udp', 'tcp'].map(protocol => `turn:${env.ANNOUNCED_IP}:3478?transport=${protocol}`);
  const seconds = env.TURN_TTL_SECONDS ?? '3600';
  const ttl = Number(seconds);
  if (!/^[1-9]\d{2,3}$/.test(seconds) || ttl < 300 || ttl > 3600) throw new Error('Invalid TURN_TTL_SECONDS');
  // Coalesce retries on the same live transport; release with the transport.
  const leases = new WeakMap<object, { server: IceServer; refreshAt: number }>();
  const transportIce = (transport: object): TransportIce => {
    const now = Date.now();
    let lease = leases.get(transport);
    if (!lease || now >= lease.refreshAt) {
      // coturn REST: timestamp in seconds, opaque username, standard Base64.
      const username = `${Math.floor(now / 1000) + ttl}:${randomBytes(16).toString('hex')}`;
      const credential = createHmac('sha1', secret).update(username).digest('base64');
      lease = { server: { urls: endpoints, username, credential }, refreshAt: now + ttl * 500 };
      leases.set(transport, lease);
    }
    return { iceServers: [lease.server], turnRefreshMs: lease.refreshAt - now };
  };
  return { iceTransportPolicy, transportIce };
}
