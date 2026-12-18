// Integration test: host/guest join, invite-code gating, raise-hand → approve.
// Run against a running server (see README). Requires socket.io-client.
import { io } from 'socket.io-client';

const URL = process.env.URL || 'http://127.0.0.1:3200';
const ROOMID = process.env.ROOMID;
const INVITE = process.env.INVITE;
const TOKEN = process.env.TOKEN;

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? 'PASS' : 'FAIL'}: ${name}${extra ? ' — ' + extra : ''}`);
};

function connect() {
  return io(URL, { transports: ['websocket'], reconnection: false });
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
  const host = connect();
  await new Promise((r) => host.on('connect', r));
  const hostJoin = await join(host, { roomId: ROOMID, displayName: 'Giáo viên', role: 'host', token: TOKEN });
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
  // (verify via host's peersUpdated — check the guest's canSpeak flag)
  const hostPeers = await new Promise((resolve) => {
    host.emit('chat', { text: 'ping' }); // noop; just ensure we can read
    // Instead, directly inspect: we already have peers list via another join
    resolve(null);
  });

  // Re-join a probe host to read the current peer list.
  const probe = connect();
  await new Promise((r) => probe.on('connect', r));
  const probeJoin = await join(probe, { roomId: ROOMID, displayName: 'Probe', role: 'host', token: TOKEN });
  const guestPeer = (probeJoin.peers ?? []).find((p) => p.id === guest.id);
  ok('guest canSpeak=true after approve', guestPeer?.canSpeak === true, JSON.stringify(guestPeer));
  probe.close();

  // --- Revoke ---
  const guestRevoked = waitFor(guest, 'speak-revoked');
  host.emit('revoke-speak', { peerId: guest.id });
  const revoked = await guestRevoked;
  ok('guest got speak-revoked', !!revoked);

  const failCount = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failCount}/${results.length} passed`);
  host.close();
  guest.close();
  process.exit(failCount === 0 ? 0 : 1);
}

main();