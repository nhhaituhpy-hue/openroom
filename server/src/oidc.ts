import type http from 'node:http';
import * as oauth from 'oauth4webapi';
import { store } from './store.js';
import { loginGeneration, isEmailAllowed, issueSession, revokeSession } from './auth.js';
import { config } from './config.js';
import { readCookie, sessionCookie, sessionCookieHeader } from './browserSession.js';

// The public origin is explicit; never construct redirects from Host or forwarded headers.
export function oidcSettings() {
  const { OIDC_ENABLED, OIDC_ISSUER: issuer, OIDC_ORIGIN: origin, OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: secret, OIDC_ADMIN_GROUP: adminGroup, OIDC_HOST_GROUP: hostGroup } = process.env;
  if (OIDC_ENABLED !== '1' || !store.data.admin.configured || !issuer || !origin ||
      !clientId?.trim() || !secret?.trim() || !adminGroup?.trim() || !hostGroup?.trim() ||
      adminGroup === hostGroup) return;
  try {
    const idp = new URL(issuer);
    const app = new URL(origin);
    if (app.protocol !== 'https:' || app.origin !== origin || idp.protocol !== 'https:' ||
        idp.username || idp.password || /[?#]/.test(issuer) ||
        (idp.href !== issuer && idp.origin !== issuer)) return;
    return { issuer, origin, clientId, secret, adminGroup, hostGroup };
  } catch { return; }
}

type Settings = NonNullable<ReturnType<typeof oidcSettings>>;
const callback = '/api/auth/oidc/callback';
const binding = '__Host-openroom-flow';
const pending = new Map<string, {
  generation: number; previous?: string; browser: string; verifier: string; nonce: string; expires: number; server: oauth.AuthorizationServer;
}>();

function redirect(res: http.ServerResponse, location: string, cookie?: string | string[]): true {
  if (cookie) res.setHeader('set-cookie', cookie);
  res.writeHead(303, { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  res.end();
  return true;
}

async function start(cfg: Settings, req: http.IncomingMessage, res: http.ServerResponse) {
  const generation = loginGeneration();
  for (const [key, flow] of pending) if (flow.expires <= Date.now()) pending.delete(key);
  if (pending.size >= 1024) throw new Error('busy');
  const issuer = new URL(cfg.issuer);
  const response = await oauth.discoveryRequest(issuer, { signal: AbortSignal.timeout(5000) });
  const server = await oauth.processDiscoveryResponse(issuer, response);
  if (server.issuer !== cfg.issuer || !server.authorization_endpoint || !server.token_endpoint ||
      !server.jwks_uri || (server.code_challenge_methods_supported && !server.code_challenge_methods_supported.includes('S256')))
    throw new Error('unsupported provider');
  for (const endpoint of [server.authorization_endpoint, server.token_endpoint, server.jwks_uri]) {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('unsafe endpoint');
  }
  const url = new URL(server.authorization_endpoint);
  const verifier = oauth.generateRandomCodeVerifier();
  const nonce = oauth.generateRandomNonce();
  const state = oauth.generateRandomState();
  const browser = oauth.generateRandomState();
  const params = { response_type: 'code', scope: 'openid email groups', client_id: cfg.clientId,
    redirect_uri: cfg.origin + callback, state, nonce, code_challenge_method: 'S256',
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier) };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (pending.size >= 1024) throw new Error('busy');
  pending.set(state, { generation, previous: sessionCookie(req), browser, verifier, nonce, server, expires: Date.now() + 300_000 });
  return redirect(res, url.href, `${binding}=${browser}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=300`);
}

async function finish(cfg: Settings, req: http.IncomingMessage, res: http.ServerResponse, params: URLSearchParams) {
  const state = params.get('state') ?? '';
  const flow = pending.get(state);
  if (!flow || readCookie(req, binding) !== flow.browser) throw new Error('unbound state');
  pending.delete(state); // consume before any asynchronous work
  if (flow.generation !== loginGeneration() || flow.expires <= Date.now() || flow.server.issuer !== cfg.issuer || params.getAll('state').length !== 1 ||
      params.getAll('code').length !== 1 || params.has('error') || params.has('access_token') || params.has('id_token'))
    throw new Error('invalid response');
  const client: oauth.Client = { client_id: cfg.clientId, id_token_signed_response_alg: 'RS256', [oauth.clockTolerance]: 0 };
  const validated = oauth.validateAuthResponse(flow.server, client, params, state);
  const response = await oauth.authorizationCodeGrantRequest(flow.server, client, oauth.ClientSecretBasic(cfg.secret),
    validated, cfg.origin + callback, flow.verifier, { signal: AbortSignal.timeout(5000) });
  const result = await oauth.processAuthorizationCodeResponse(flow.server, client, response,
    { expectedNonce: flow.nonce, requireIdToken: true });
  await oauth.validateApplicationLevelSignature(flow.server, response, { signal: AbortSignal.timeout(5000) });
  const claims = oauth.getValidatedIdTokenClaims(result);
  const aud = claims?.aud;
  const soleAudience = aud === cfg.clientId || (Array.isArray(aud) && aud.length === 1 && aud[0] === cfg.clientId);
  if (!claims || claims.iss !== cfg.issuer || !soleAudience ||
      (claims.azp !== undefined && claims.azp !== cfg.clientId) || typeof claims.sub !== 'string' || !claims.sub.trim() ||
      claims.iat > Date.now() / 1000 || claims.email_verified !== true || typeof claims.email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) || !Array.isArray(claims.groups) ||
      !claims.groups.every(v => typeof v === 'string')) throw new Error('invalid identity');
  if (flow.generation !== loginGeneration() || flow.expires <= Date.now()) throw new Error('expired flow');
  const email = claims.email.toLowerCase();
  const admin = email === store.data.admin.email;
  if (admin ? !claims.groups.includes(cfg.adminGroup) : !isEmailAllowed(email) || !claims.groups.includes(cfg.hostGroup))
    throw new Error('not allowed');
  // A cross-site redirect may omit the Strict cookie. The single-use, browser-bound
  // transaction also identifies the session being replaced on this device.
  revokeSession(flow.previous);
  const current = sessionCookie(req);
  if (current && current !== flow.previous) revokeSession(current);
  const ttl = Math.min(config.sessionTtlMs, 3600_000);
  const session = sessionCookieHeader(issueSession(email, admin ? 'admin' : 'host', ttl), ttl);
  return redirect(res, admin ? '/admin' : '/home', [session, `${binding}=; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=0`]);
}

export async function handleOidc(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const cfg = oidcSettings();
  if (!cfg || req.method !== 'GET') return false;
  try {
    if (url.pathname === '/api/auth/oidc/start') return await start(cfg, req, res);
    if (url.pathname === callback) return await finish(cfg, req, res, url.searchParams);
    return false;
  } catch {
    // Provider exceptions can include credentials. Never log or forward them.
    return redirect(res, '/?tab=host&oidc=failed');
  }
}
