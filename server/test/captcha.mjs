import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';

const context = {roomId:'room', inviteCode:'private-invite', hostname:'room.example.test'};
const settings = {revision:'initial', enabled:true, burst:20, roomLimit:120, retrySeconds:2,
  mode:'auto', provider:'altcha', siteKey:''};
const payload = (challenge, solution) => Buffer.from(JSON.stringify({challenge, solution})).toString('base64');

test('official ALTCHA v2 solution completes on the issuing socket only once', async () => {
  const {issueCaptcha, verifyCaptcha, hasChallenge} = await import('../dist/captcha.js');
  const socket = {};
  assert.ok(!hasChallenge(socket));
  const issued = await issueCaptcha(socket, context, settings);
  assert.deepEqual(Object.keys(issued).sort(), ['challenge','id','provider']);
  assert.equal(issued.provider, 'altcha');
  assert.ok(!JSON.stringify(issued).includes(context.inviteCode));
  const {id, challenge} = JSON.parse(JSON.stringify(issued));
  assert.equal(challenge.parameters.algorithm, 'PBKDF2/SHA-256');
  assert.ok(challenge.signature && challenge.parameters.keySignature && challenge.parameters.expiresAt);
  const solution = await solveChallenge({challenge, deriveKey, timeout:30000});
  assert.ok(solution);
  const token = payload(challenge, solution);
  assert.equal(await verifyCaptcha({}, context, settings, id, token), false);
  assert.ok(hasChallenge(socket));
  const pending = verifyCaptcha(socket, context, settings, id, token);
  assert.ok(!hasChallenge(socket));
  assert.equal(await verifyCaptcha(socket, context, settings, id, token), false);
  assert.equal(await pending, true);
  const next = await issueCaptcha(socket, context, settings);
  assert.notEqual(id, next.id);
  assert.equal(await verifyCaptcha(socket, context, settings, next.id, token), false);
});

const turnstile = {...settings, provider:'turnstile', siteKey:'site_'+'x'.repeat(17), secret:crypto.randomUUID()};
const answer = issued => ({success:true, hostname:context.hostname, action:issued.action, cdata:issued.cData});

test('Turnstile posts only to Siteverify with a deadline and checks all bindings', async t => {
  let calls = 0, reply, request;
  t.mock.method(globalThis,'fetch', async (url, options) => {
    calls++;
    request = {url, options};
    return reply();
  });
  const {issueCaptcha, verifyCaptcha} = await import('../dist/captcha.js');
  const socket = {};
  const issued = await issueCaptcha(socket, context, turnstile);
  assert.deepEqual(Object.keys(issued).sort(), ['action','cData','id','provider','siteKey']);
  assert.equal(issued.provider, 'turnstile');
  assert.equal(issued.siteKey, turnstile.siteKey);
  assert.equal(issued.action, 'openroom_join');
  assert.match(issued.cData, /^[A-Za-z0-9_-]{22,255}$/);
  assert.ok(!JSON.stringify(issued).includes(turnstile.secret));
  assert.equal(calls, 0);
  reply = () => Response.json(answer(issued));
  assert.ok(await verifyCaptcha(socket, context, turnstile, issued.id, 'fixture-response'));
  assert.equal(await verifyCaptcha(socket, context, turnstile, issued.id, 'fixture-response'), false);
  assert.equal(request.url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
  const {method,redirect,body,signal} = request.options;
  assert.equal(method, 'POST');
  assert.equal(redirect, 'error');
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual([...body.keys()].sort(), ['response','secret']);
  assert.ok(body.get('secret') === turnstile.secret && body.get('response') === 'fixture-response');
  assert.equal(calls, 1);
  for (const change of [{success:'true'},{success:false},{hostname:'sub.'+context.hostname},
    {hostname:''},{action:'other'},{cdata:issued.cData},{cdata:undefined},'network','http','malformed','large']) {
    const target = {};
    const next = await issueCaptcha(target, context, turnstile);
    assert.notEqual(next.cData, issued.cData);
    reply = () => {
      if (change === 'network') throw new Error(turnstile.secret);
      if (change === 'http') return Response.json(answer(next), {status:500});
      if (change === 'malformed') return new Response('not JSON');
      if (change === 'large') return Response.json({...answer(next),data:'x'.repeat(65536)});
      return Response.json({...answer(next), ...change});
    };
    const before = calls;
    assert.equal(await verifyCaptcha(target, context, turnstile, next.id, 'fixture'), false);
    assert.equal(calls, before+1);
  }
});

test('wrong context, missing configuration and invalid tokens never contact a provider', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected'); });
  const {issueCaptcha, verifyCaptcha, hasChallenge} = await import('../dist/captcha.js');
  for (const invalid of [{secret:''},{siteKey:''},{provider:'other'}]) {
    await assert.rejects(issueCaptcha({}, context, {...turnstile,...invalid}), {message:'captcha-unavailable'});
  }
  await assert.rejects(issueCaptcha({}, {...context,hostname:''}, turnstile));
  for (const [ctx, config, token, id] of [[{roomId:'other'}],[{inviteCode:'rotated'}],[{hostname:'other'}],
    [{},{revision:'updated'}],[{},{provider:'altcha'}],[{},{siteKey:'different'}],[{},{},'x','wrong'],
    [{},{},null],[{},{},{}],[{},{},''],[{},{},'x'.repeat(2049)]]) {
    const socket = {};
    const issued = await issueCaptcha(socket, context, turnstile);
    assert.equal(await verifyCaptcha(socket, {...context,...ctx}, {...turnstile,...config},
      id ?? issued.id, token === undefined ? 'fixture' : token), false);
    assert.ok(!hasChallenge(socket));
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('expires before and during verification; caps retries and concurrent issuance on each socket', async t => {
  const {issueCaptcha,verifyCaptcha,hasChallenge} = await import('../dist/captcha.js?expiry');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const socket = {};
  const issued = await issueCaptcha(socket, context, turnstile);
  const fetch = t.mock.method(globalThis,'fetch',async () => { throw new Error('unexpected'); });
  now += 120000;
  assert.ok(!hasChallenge(socket));
  assert.equal(await verifyCaptcha(socket, context, turnstile, issued.id, 'fake'), false);
  assert.equal(fetch.mock.callCount(),0);
  const fresh = await issueCaptcha(socket, context, turnstile);
  fetch.mock.mockImplementation(async () => {
    now += 120000;
    return Response.json(answer(fresh));
  });
  const pending = verifyCaptcha(socket, context, turnstile, fresh.id, 'fake');
  await assert.rejects(issueCaptcha(socket, context, settings), {message:'captcha-unavailable'});
  assert.equal(await pending,false);
  const pair = await Promise.allSettled([issueCaptcha(socket, context, settings),issueCaptcha(socket, context, settings)]);
  assert.deepEqual(pair.map(p => p.status), ['fulfilled','rejected']);
  for (let i = 0; i < 4; i++) await issueCaptcha(socket,context,turnstile);
  await assert.rejects(issueCaptcha(socket, context, settings), {message:'captcha-unavailable'});
  now += 60000;
  assert.ok(await issueCaptcha(socket,context,turnstile));
});

test('bounded outstanding challenges and no unbounded provider work queue', async t => {
  const {issueCaptcha,verifyCaptcha} = await import('../dist/captcha.js?limits');
  const sockets = Array.from({length:1024}, () => ({}));
  const issued = await Promise.all(sockets.map(socket => issueCaptcha(socket, context, turnstile)));
  await assert.rejects(issueCaptcha({},context,turnstile), {message:'captcha-unavailable'});
  let release;
  const deferred = new Promise(resolve => {release = resolve;});
  const fetch = t.mock.method(globalThis, 'fetch', async () => {await deferred; return Response.json({success:false});});
  const pending = sockets.slice(0,32).map((socket,i) => verifyCaptcha(socket,context,turnstile,issued[i].id,'fixture'));
  assert.equal(fetch.mock.callCount(),16);
  release();
  assert.ok((await Promise.all(pending)).every(result => result === false));
  assert.equal(fetch.mock.callCount(),16);
  assert.ok(await issueCaptcha({},context,turnstile));
  const generations = await Promise.allSettled(Array.from({length:32},() => issueCaptcha({},context,settings)));
  assert.equal(generations.filter(result => result.status === 'fulfilled').length, 16);
});

test('reject malformed or substituted ALTCHA payloads, never dispatch client-selected KDF work', async () => {
  const {issueCaptcha,verifyCaptcha} = await import('../dist/captcha.js');
  const fake = {counter:5050, derivedKey:'0'.repeat(64)};
  for (const encode of [() => null, () => 'x'.repeat(4097), () => 'not base64', () => 'e30=',
    challenge => payload(challenge, fake), challenge => payload(challenge, {...fake,counter:1e20}),
    challenge => payload(challenge, {...fake,derivedKey:'a'.repeat(2000)}),
    challenge => {challenge.parameters.cost = 1e9; return payload(challenge,fake);}]) {
    const socket = {};
    const {id,challenge} = await issueCaptcha(socket,context,settings);
    assert.equal(await verifyCaptcha(socket,context,settings,id,encode(challenge)),false);
  }
});

test('Siteverify timeout fails closed without retrying or logging upstream errors', async t => {
  const {issueCaptcha,verifyCaptcha} = await import('../dist/captcha.js');
  const socket = {};
  const {id} = await issueCaptcha(socket,context,turnstile);
  const controller = new AbortController();
  const timeout = t.mock.method(AbortSignal,'timeout', () => controller.signal);
  const logs = ['warn','error','log'].map(name => t.mock.method(console,name, () => {}));
  const fetch = t.mock.method(globalThis,'fetch', async (_, {signal}) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error(turnstile.secret)), {once:true});
  }));
  const pending = verifyCaptcha(socket,context,turnstile,id,'fixture');
  assert.equal(timeout.mock.calls[0].arguments[0],5000);
  controller.abort();
  assert.equal(await pending, false);
  assert.equal(fetch.mock.callCount(),1);
  assert.ok(logs.every(log => log.mock.callCount() === 0));
});
