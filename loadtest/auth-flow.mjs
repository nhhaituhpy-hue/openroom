// Integration test: host/guest join, invite-code gating, raise-hand → approve.
// Run against a running server (see README). Requires socket.io-client.
import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://127.0.0.1:3200';
const ROOMID = process.env.ROOMID;
const INVITE = process.env.INVITE;
const COOKIE = process.env.COOKIE;
if (!COOKIE) throw new Error('missing fixture cookie');

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${extra ? ' — ' + extra : ''}`);
};

function connect(cookie = '') {
  return io(URL, { extraHeaders: { origin: new globalThis.URL(URL).origin, cookie }, transports: ['websocket'], reconnection: false });
}

function join(socket, payload) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ error: 'timeout' }), 8000);
    socket.emit('join', payload, (resp) => {
      clearTimeout(t);
      resolve(resp ?? { error: 'no-ack' });
    });
  });
}

function waitFor(socket, event, ms = 5000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    socket.once(event, (d) => {
      clearTimeout(t);
      resolve(d);
    });
  });
}

async function main() {
  // --- Host join ---
  const host = connect(COOKIE);
  await new Promise((r) => host.on('connect', r));
  const hostJoin = await join(host, { roomId: ROOMID, displayName: 'Giáo viên', role: 'host' });
  ok('host join ok', hostJoin.ok === true, JSON.stringify(hostJoin).slice(0, 120));
  ok('host role=host', hostJoin.role === 'host');
  ok('host canSpeak=true', hostJoin.canSpeak === true);

  // --- Guest join via invite code ---
  const guest = connect();
  await new Promise((r) => guest.on('connect', r));
  const guestJoin = await join(guest, { inviteCode: INVITE, displayName: 'Học viên', role: 'guest' });
  ok('guest join ok', guestJoin.ok === true, JSON.stringify(guestJoin).slice(0, 120));
  ok('guest role=guest', guestJoin.role === 'guest');
  ok('guest canSpeak=false', guestJoin.canSpeak === false);

  // --- Invalid invite rejected ---
  const bad = connect();
  await new Promise((r) => bad.on('connect', r));
  const badJoin = await join(bad, { inviteCode: 'ZZZZZZZZ', displayName: 'X', role: 'guest' });
  ok('invalid invite rejected', badJoin.error === 'invalid-invite', JSON.stringify(badJoin));
  bad.close();

  // --- Host join with bad token rejected ---
  const badHost = connect();
  await new Promise((r) => badHost.on('connect', r));
  const badHostJoin = await join(badHost, { roomId: ROOMID, displayName: 'X', role: 'host', token: 'bogus' });
  ok('bad token rejected', badHostJoin.error === 'unauthorized', JSON.stringify(badHostJoin));
  badHost.close();

  // --- Guest produce gated before approval ---
  const guestProduce = await new Promise((resolve) => {
    guest.emit('produce', { transportId: 'x', kind: 'audio', rtpParameters: {}, appData: {} }, (resp) =>
      resolve(resp ?? {}),
    );
  });
  ok('guest produce gated', guestProduce.error === 'not-authorized', JSON.stringify(guestProduce));

  // --- Raise hand → host notified ---
  const hostHand = waitFor(host, 'hand-raised');
  guest.emit('raise-hand');
  const hand = await hostHand;
  ok('host got hand-raised', !!hand && hand.peerId === guest.id, JSON.stringify(hand));

  // --- Approve → guest gets speak-approved ---
  const guestApproved = waitFor(guest, 'speak-approved');
  host.emit('approve-speak', { peerId: guest.id });
  const approved = await guestApproved;
  ok('guest got speak-approved', !!approved);

  // After approval, guest canSpeak should be true in the peers list broadcast.
  await new Promise((r) => setTimeout(r, 500));
  // (verify via a fresh join — check the guest's canSpeak flag)
  const hostPeers = await new Promise((resolve) => {
    host.emit('chat', { text: 'ping' }); // noop; just ensure we can read
    // Instead, directly inspect: we already have peers list via another join
    resolve(null);
  });

  // Re-join a probe host to read the current peer list.
  const probe = connect(COOKIE);
  await new Promise((r) => probe.on('connect', r));
  const probeJoin = await join(probe, { roomId: ROOMID, displayName: 'Probe', role: 'host' });
  const guestPeer = (probeJoin.peers ?? []).find((p) => p.id === guest.id);
  ok('guest canSpeak=true after approve', guestPeer?.canSpeak === true, JSON.stringify(guestPeer));
  probe.close();

  // --- Revoke ---
  const guestRevoked = waitFor(guest, 'speak-revoked');
  host.emit('revoke-speak', { peerId: guest.id });
  const revoked = await guestRevoked;
  ok('guest got speak-revoked', !!revoked);

  // --- Roster deltas: one event per change, never the whole roster -------
  const seen = [];
  host.onAny((ev) => seen.push(ev));
  const updateFor = (socket, pred) =>
    new Promise((resolve) => {
      const t = setTimeout(() => {
        socket.off('peerUpdated', onUpdate);
        resolve(null);
      }, 4000);
      const onUpdate = (p) => {
        if (!pred(p)) return;
        clearTimeout(t);
        socket.off('peerUpdated', onUpdate);
        resolve(p);
      };
      socket.on('peerUpdated', onUpdate);
    });

  // A second guest must not be told about other people's requests.
  const bystander = connect();
  await new Promise((r) => bystander.on('connect', r));
  await join(bystander, { inviteCode: INVITE, displayName: 'Người nghe', role: 'guest' });
  let bystanderGotHand = false;
  bystander.on('hand-raised', () => (bystanderGotHand = true));

  let raised = updateFor(host, (p) => p.id === guest.id && p.handRaised);
  let hostHand2 = waitFor(host, 'hand-raised');
  guest.emit('raise-hand');
  const up = await raised;
  await hostHand2;
  ok('raise-hand sends peerUpdated with a queue timestamp', !!up && up.handRaisedAt > 0, JSON.stringify(up));
  ok('guests are not sent other guests’ hand-raised', bystanderGotHand === false);

  // Guest takes the hand down again.
  let lowered = updateFor(host, (p) => p.id === guest.id && !p.handRaised);
  guest.emit('lower-hand', {});
  const down = await lowered;
  ok('guest can lower their own hand', !!down && down.handRaisedAt === 0, JSON.stringify(down));

  // A guest cannot dismiss someone else's request; a host can.
  raised = updateFor(host, (p) => p.id === guest.id && p.handRaised);
  guest.emit('raise-hand');
  await raised;
  let wrongly = updateFor(host, (p) => p.id === guest.id && !p.handRaised);
  bystander.emit('lower-hand', { peerId: guest.id });
  const leaked = await Promise.race([wrongly, new Promise((r) => setTimeout(() => r('still-raised'), 1200))]);
  ok('a guest cannot lower another guest’s hand', leaked === 'still-raised', JSON.stringify(leaked));

  const told = waitFor(guest, 'hand-lowered');
  lowered = updateFor(host, (p) => p.id === guest.id && !p.handRaised);
  host.emit('lower-hand', { peerId: guest.id });
  ok('host can dismiss a request', !!(await lowered));
  ok('guest is told the request was dismissed', !!(await told));

  ok('no full-roster broadcast', !seen.includes('peersUpdated'), seen.join(','));
  bystander.close();

  const failCount = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failCount}/${results.length} passed`);
  host.close();
  guest.close();
  process.exit(failCount === 0 ? 0 : 1);
}

main();