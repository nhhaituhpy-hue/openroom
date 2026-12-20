import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

// Load the same extensionless TS, CSS and QR imports as the admin page, without a server.
const [bundle] = await build({
  root: fileURLToPath(new URL('..', import.meta.url)),
  configFile: false, envFile: false, logLevel: 'silent',
  build: { write: false, lib: { entry: 'src/admin-room.ts', formats: ['es'] } },
});
const code = bundle.output.find(entry => entry.type === 'chunk').code;
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => 'en', removeItem() {} } });
const { roomRequest, currentInvite } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);

test('instant creation sends only a trimmed name and admission policy; the server sets expiry', () => {
  assert.deepEqual(roomRequest('', true), { name: 'Instant meeting', waitingRoom: true });
  assert.deepEqual(roomRequest('  Lớp 10A  ', false), { name: 'Lớp 10A', waitingRoom: false });
  assert.equal(roomRequest('  ', true), null);
  assert.equal(roomRequest('x\ty', true), null);
  assert.equal(roomRequest('x'.repeat(121), true), null);
  assert.equal(roomRequest('x'.repeat(120), true).name.length, 120);
});

const page = 'https://class.example:8443/admin?room=host#key';
const room = {
  roomId: 'aabbcc', name: 'Lớp 10A', waitingRoom: true, inviteCode: 'ABCD2345', inviteExpiresAt: 1001,
  inviteUrl: 'https://other.example/?invite=UNRELATED#key',
};

test('the preview follows only the created room; an old click cannot export a replacement', () => {
  const rotated = { ...room, inviteCode: 'ZYXW5432' };
  const rooms = [{ ...room, roomId: 'different' }, rotated];
  const preview = currentInvite(page, room.roomId, rooms, 1000);
  assert.equal(preview.link, 'https://class.example:8443/?invite=ZYXW5432');
  assert.equal(currentInvite(page, room.roomId, rooms, 1000, room.inviteCode), null);
  assert.equal(currentInvite(page, room.roomId, rooms, 1000, rotated.inviteCode).link, preview.link);
});

test('no preview or export after closure, expiry, revocation, or an invalid response', () => {
  assert.equal(currentInvite(page, room.roomId, [room], 1001), null);
  for (const rooms of [[], [{ ...room, roomId: 'different' }], [{ ...room, inviteRevoked: true }],
    [{ ...room, inviteCode: 'ABC#key' }], [{ ...room, e2ee: 'unexpected' }], [{ ...room, inviteExpiresAt: undefined }]]) {
    assert.equal(currentInvite(page, room.roomId, rooms, 1000), null);
  }
});
