import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GROUP_MAX, GroupRegistry, dropGroupRegistry, groupIdFor, groupRegistryFor, groupsBlock, isGroupRoom } from '../dist/groups.js';

test('RP-40a a group is a separate room: one seat per guest, bounded count, nothing persisted', () => {
  const main = 'room-main-1';
  const reg = new GroupRegistry(main);
  const ids = [];
  for (let i = 0; i < GROUP_MAX; i++) {
    const g = reg.create();
    assert.ok(g, `group ${i + 1} is created`);
    ids.push(g.id);
    assert.equal(g.id, groupIdFor(main, i + 1));
    assert.ok(isGroupRoom(g.id), 'a group id is never a main room id');
  }
  assert.equal(reg.create(), null, 'the ninth group is refused');
  assert.equal(new Set(ids).size, GROUP_MAX, 'ids are unique');
  assert.equal(reg.list().length, GROUP_MAX);

  // invite → accept; single use; a guest is in one group at a time
  assert.equal(reg.invite(ids[0], 'p1'), true);
  assert.equal(reg.invite(ids[0], 'p1'), false, 'no second invite to the same group');
  assert.equal(reg.pendingInvite('p1'), ids[0]);
  assert.equal(reg.accept('p1'), ids[0]);
  assert.equal(reg.pendingInvite('p1'), null, 'the invite is single use');
  assert.equal(reg.accept('p1'), null);
  assert.equal(reg.groupOf('p1'), ids[0]);
  assert.equal(reg.invite(ids[1], 'p1'), true);
  assert.equal(reg.accept('p1'), ids[1]);
  assert.deepEqual(reg.list().find((g) => g.id === ids[0]).members, [], 'leaving the first group');
  assert.deepEqual(reg.list().find((g) => g.id === ids[1]).members, ['p1']);
  assert.equal(reg.invite('nope', 'p2'), false, 'no invite into a group that does not exist');
  assert.equal(reg.accept('p2'), null);

  // leave and forget
  assert.equal(reg.leave('p1'), ids[1]);
  assert.equal(reg.groupOf('p1'), null);
  assert.equal(reg.leave('p1'), null);
  reg.invite(ids[0], 'p3');
  assert.equal(reg.forget('p3'), null, 'an invited peer that disconnects is not in a group');
  assert.equal(reg.pendingInvite('p3'), null);

  // close returns members and drops invites for that group
  reg.invite(ids[0], 'p4');
  reg.accept('p4');
  reg.invite(ids[0], 'p5');
  assert.deepEqual(reg.close(ids[0]), ['p4']);
  assert.equal(reg.groupOf('p4'), null);
  assert.equal(reg.pendingInvite('p5'), null);
  assert.deepEqual(reg.close(ids[0]), []);

  // empty groups are reclaimable after the idle window, busy ones are not
  const reg2 = new GroupRegistry(main);
  const a = reg2.create('Nhóm A');
  const b = reg2.create();
  reg2.invite(a.id, 'q1');
  reg2.accept('q1');
  assert.deepEqual(reg2.emptyGroups(1000, Date.now() + 5000), [b.id], 'only the empty group');
  assert.equal(a.name, 'Nhóm A');

  // closeAll empties every group
  const all = reg2.closeAll();
  assert.equal(all.length, 2);
  assert.equal(reg2.list().length, 0);
  assert.equal(reg2.groupOf('q1'), null);

  // in memory only, shared per main room, dropped with it
  const shared = groupRegistryFor('room-x');
  assert.equal(groupRegistryFor('room-x'), shared);
  assert.notEqual(groupRegistryFor('room-y'), shared, 'rooms never share a registry');
  dropGroupRegistry('room-x');
  assert.notEqual(groupRegistryFor('room-x'), shared);
  const src = readFileSync(new URL('../src/groups.ts', import.meta.url), 'utf8');
  assert.ok(!/store\.save|writeFile|fs\.|fetch\s*\(|http\.request/.test(src), 'no disk, no network');
});

test('RP-40a groups are refused for protected, encrypted, recording or paused rooms', () => {
  assert.equal(groupsBlock({}), null);
  assert.equal(groupsBlock({ e2ee: true }), 'groups-disabled');
  assert.equal(groupsBlock({ protectedRoom: true }), 'groups-disabled');
  assert.equal(groupsBlock({ recording: true }), 'recording');
  assert.equal(groupsBlock({ onBreak: true }), 'on-break');
  assert.equal(groupsBlock({ e2ee: true, recording: true }), 'groups-disabled', 'protection wins');
  assert.equal(isGroupRoom('g-abc-1'), true);
  assert.equal(isGroupRoom('abc123'), false);
  assert.equal(isGroupRoom('G-abc'), false, 'ids are lowercase');
});

test('RP-40b a move is host-invited, confirmed by the guest, and never touches the main room record', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('--- Breakout groups (RP-40)'), src.indexOf('const onLeave = (): void => {'));
  assert.ok(block.includes("socket.on('groups:create'") && block.includes("socket.on('groups:move'"));
  assert.ok(block.includes("socket.on('group:join'") && block.includes("socket.on('group:leave'"));
  assert.ok(block.includes('if (peer.role !== \'host\') return ack?.({ error: \'forbidden\' })'), 'only the host creates a group');
  assert.ok(block.includes("if (peer.role !== 'host' || roomId !== mainRoomId) return ack?.({ error: 'forbidden' })"), 'the host invites from the main room');
  assert.ok(block.includes("if (!target.canSpeak) return ack?.({ error: 'not-eligible' })"), 'a listener is never moved');
  assert.ok(block.includes("if (registry.pendingInvite(peer.id) !== groupId) return ack?.({ error: 'not-invited' })"), 'the guest must have the invitation');
  assert.ok(block.includes('await sfu.getOrCreateRoom(targetId)'), 'the group is its own SFU room');
  assert.ok(block.includes('socket.join(targetId)') && block.includes('void socket.leave(from)'), 'the socket room follows the peer');
  assert.ok(block.includes("io.to(from).emit('peerLeft', peer.id)"), 'the old room sees the peer go');
  assert.ok(block.includes('fresh.canSpeak = canSpeak'), 'speaking permission follows the peer');
  assert.ok(src.includes("if (isGroupRoom(roomId) && data?.appData?.mediaType === 'screen') return ackErr(ack, 'share-disabled-in-group')"), 'no screen share inside a group');
  assert.ok(src.includes('const home = mainRoomId ?? roomId;') && src.includes('closeAttendance(home, peer.id, Date.now())'), 'attendance still belongs to the main room');
  assert.ok(src.includes('groupRegistryFor(room.id).closeAll()'), 'closing the main room closes its groups');
  assert.ok(block.includes("if (block) return ack?.({ error: block })"), 'the guards are checked before creating or inviting');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("this.socket.on('group:invite'"));
  assert.ok(client.includes("this.socket.emit('group:join'") && client.includes("this.socket.emit('group:leave'"));
  assert.ok(client.includes('this.applyGroupState(ack)'), 'the client rebuilds its transports after a move');
  assert.ok(client.includes('this.releaseMedia();'), 'old transports and tracks are released first');
  assert.ok(client.includes("this.socket.on('group:closed'"));
});
