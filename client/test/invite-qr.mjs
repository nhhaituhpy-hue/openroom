import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import { guestLink, drawQR } from '../src/invite-qr.ts';

const page = 'https://user:pass@class.example:8443/home?room=host&otp=123456&token=secret#media-key';
const room = { inviteCode: 'ABCD2345', inviteExpiresAt: 1001, inviteUrl: 'https://elsewhere.example/?invite=ZZZZ#key', e2ee: 'commitment' };

test('guest link is rebuilt from the HTTP origin and only the current code', () => {
  assert.equal(guestLink(page, room, 1000), 'https://class.example:8443/?invite=ABCD2345');
  assert.equal(guestLink('http://127.0.0.1:8080/', { inviteCode: 'LEGACY' }), 'http://127.0.0.1:8080/?invite=LEGACY');
});

test('closed, stale and malformed invitations cannot produce a share link', () => {
  assert.equal(guestLink(page, room, 1001), null);
  assert.equal(guestLink(page, { ...room, inviteRevoked: true }, 10), null);
  assert.equal(guestLink('file:///tmp/room', room, 10), null);
  for (const inviteCode of ['', 'AAA#key', 'ABC&token=xyz', 'A?room=host', 'abc/xyz', 'ABC%23', undefined]) {
    assert.equal(guestLink(page, { inviteCode }), null);
  }
});

test('independent decoder reads the exact guest URL and rotation changes the payload', () => {
  for (const inviteCode of ['ABCD2345', 'XY9TEK38']) {
    const link = guestLink(page, { ...room, inviteCode }, 1000);
    const side = 1024;
    const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
    const ctx = { fillRect(x, y, w, h) {
      if (this.fillStyle !== '#000') return;
      for (let j = y; j < y + h; j++) {
        for (let i = x; i < x + w; i++) pixels.fill(0, (j * side + i) * 4, (j * side + i) * 4 + 3);
      }
    } };
    drawQR(ctx, side, link);
    const code = jsQR(pixels, side, side);
    assert.equal(code?.data, `https://class.example:8443/?invite=${inviteCode}`);
    assert.ok(code.location.topLeftCorner.x >= 4 * Math.floor(side / (17 + 4 * code.version + 8)));
  }
});
