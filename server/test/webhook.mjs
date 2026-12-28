import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webhook-'));
process.env.DATA_DIR = dir;
const { readWebhook, saveWebhook, sendEvent, validateWebhookUrl, notifyMeetingEnded, EVENT_TYPE } = await import('../dist/webhook.js');

// A fake receiver on the loopback interface.
const received = [];
let reply = 200;
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    received.push({ method: req.method, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.writeHead(reply, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
server.unref();
const port = server.address().port;
const hookUrl = `http://127.0.0.1:${port}/webhook/n8n-abc123`;

test('RP-58 one meeting.ended event, validated destination, no guest data, event id for dedupe, off switch', async () => {
  // defaults
  const initial = readWebhook();
  assert.equal(initial.enabled, false);
  assert.equal(initial.url, '');
  assert.deepEqual(initial.deliveries, []);

  // destination rules
  assert.equal(validateWebhookUrl('https://n8n.example.test/webhook/x').ok, true);
  assert.equal(validateWebhookUrl(`http://127.0.0.1:${port}/x`).ok, true, 'loopback http allowed for an internal receiver');
  assert.equal(validateWebhookUrl('http://192.168.1.20:5678/webhook/x').ok, true, 'private http allowed');
  assert.equal(validateWebhookUrl('http://n8n.example.test/x').error, 'blocked-host', 'plain http on the internet is refused');
  assert.equal(validateWebhookUrl('http://169.254.169.254/latest/meta-data').error, 'blocked-host', 'link-local / metadata refused');
  assert.equal(validateWebhookUrl('http://100.100.100.200/x').error, 'blocked-host');
  assert.equal(validateWebhookUrl('http://metadata.google.internal/x').error, 'blocked-host');
  assert.equal(validateWebhookUrl('https://user:pass@n8n.example.test/x').error, 'invalid-url', 'credentials in the URL refused');
  assert.equal(validateWebhookUrl('ftp://n8n.example.test/x').error, 'invalid-url');
  assert.equal(validateWebhookUrl('not a url').error, 'invalid-url');
  assert.equal(validateWebhookUrl('').error, 'invalid-url');
  assert.equal(validateWebhookUrl('https://' + 'a'.repeat(500)).error, 'invalid-url');

  // saving: revision guard, enabling needs a URL
  assert.equal(saveWebhook({ enabled: true, url: '', revision: initial.revision }).error, 'invalid-url');
  assert.equal(saveWebhook({ enabled: true, url: hookUrl, revision: 'old' }).error, 'stale');
  assert.equal(saveWebhook({ enabled: true, url: 'http://example.test/x', revision: initial.revision }).error, 'blocked-host');
  assert.equal(saveWebhook({ enabled: true, url: hookUrl, revision: initial.revision, extra: 1 }).error, 'invalid');
  const saved = saveWebhook({ enabled: false, url: hookUrl, revision: initial.revision });
  assert.equal(saved.ok, true);
  assert.equal(saved.settings.enabled, false);

  // disabled: nothing is sent, not even for a real meeting end
  notifyMeetingEnded({ roomId: 'room-1', createdAt: 1000, closedAt: 61000, peakPeers: 5, joins: 7 });
  const skipped = await sendEvent({ meetingId: 'room-1', startedAt: 'x', endedAt: 'y', durationSeconds: 60, peakParticipants: 5, joins: 7 });
  assert.equal(skipped.ok, false);
  assert.equal(skipped.error, 'disabled');
  assert.equal(received.length, 0, 'a disabled webhook sends nothing');

  // enable
  const enabled = saveWebhook({ enabled: true, url: hookUrl, revision: saved.settings.revision });
  assert.equal(enabled.ok, true);
  assert.equal(readWebhook().enabled, true);

  // test event: delivered, flagged test, same event type, dedupe id
  const testResult = await sendEvent({ meetingId: 'test', startedAt: '2026-01-05T10:00:00.000Z', endedAt: '2026-01-05T10:00:00.000Z', durationSeconds: 0, peakParticipants: 0, joins: 0 }, { test: true, force: true });
  assert.equal(testResult.ok, true);
  assert.equal(testResult.status, 200);
  assert.ok(/^evt_test_[0-9a-f-]{36}$/.test(testResult.eventId));
  assert.equal(received.length, 1);
  assert.equal(received[0].method, 'POST');
  assert.equal(received[0].headers['content-type'], 'application/json');
  assert.equal(received[0].headers['x-openroom-event'], EVENT_TYPE);
  assert.equal(received[0].headers['x-openroom-event-id'], testResult.eventId);
  assert.equal(received[0].body.type, 'meeting.ended');
  assert.equal(received[0].body.version, 1);
  assert.equal(received[0].body.test, true);
  assert.equal(received[0].body.id, testResult.eventId);

  // real meeting end: fired once, only opaque ids/times/counts, no guest data
  const meeting = { roomId: 'room-abc', inviteCode: 'SECRET-INVITE', roomName: 'Lớp 12A1 cô Lan', hostEmail: 'lan@example.test',
    createdAt: 1_700_000_000_000, closedAt: 1_700_000_060_000, peakPeers: 12, joins: 15, uniqueNames: ['Cô Lan', 'Bạn An'] };
  notifyMeetingEnded(meeting);
  for (let i = 0; i < 50 && received.length < 2; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(received.length, 2, 'one delivery for the closed meeting');
  const real = received[1];
  assert.equal(real.body.type, 'meeting.ended');
  assert.equal(real.body.test, false);
  assert.ok(/^evt_[0-9a-f-]{36}$/.test(real.body.id));
  assert.deepEqual(Object.keys(real.body.meeting).sort(), ['durationSeconds', 'endedAt', 'joins', 'meetingId', 'peakParticipants', 'startedAt']);
  assert.deepEqual(real.body.meeting, { meetingId: 'room-abc', startedAt: '2023-11-14T22:13:20.000Z', endedAt: '2023-11-14T22:14:20.000Z', durationSeconds: 60, peakParticipants: 12, joins: 15 });
  const wire = JSON.stringify(real.body);
  for (const secret of ['SECRET-INVITE', 'Lớp 12A1', 'lan@example.test', 'Cô Lan', 'Bạn An', 'hostEmail', 'inviteCode', 'uniqueNames']) {
    assert.ok(!wire.includes(secret), `payload must not contain ${secret}`);
  }
  assert.notEqual(received[1].body.id, received[0].body.id, 'each delivery has its own event id');

  // a receiver error is recorded, not thrown
  reply = 500;
  const failed = await sendEvent({ meetingId: 'room-2', startedAt: 'a', endedAt: 'b', durationSeconds: 1, peakParticipants: 0, joins: 0 }, { force: true });
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 500);
  assert.equal(failed.error, 'http-500');
  reply = 200;
  const log = readWebhook().deliveries;
  assert.equal(log.length, 3, 'test, real and failed are logged; the disabled skip is not');
  assert.equal(log[0].ok, false);
  assert.equal(log[0].test, false);
  assert.equal(log[0].status, 500);
  assert.ok(log.some((d) => d.test === true && d.ok === true));
  assert.equal(log[0].eventId, failed.eventId);

  // off switch: after disabling, a meeting end sends nothing more
  const off = saveWebhook({ enabled: false, url: hookUrl, revision: readWebhook().revision });
  assert.equal(off.ok, true);
  const before = received.length;
  notifyMeetingEnded(meeting);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(received.length, before, 'disabled again: no delivery');

  // the meeting close hook is wired once, guarded, and only in closeMeeting
  const sessions = fs.readFileSync(new URL('../src/sessions.ts', import.meta.url), 'utf8');
  assert.ok(sessions.includes('notifyMeetingEnded(m)'));
  assert.ok(sessions.includes('try { notifyMeetingEnded(m); } catch'));
  const httpApi = fs.readFileSync(new URL('../src/httpApi.ts', import.meta.url), 'utf8');
  const route = httpApi.slice(httpApi.indexOf("if (path === '/api/admin/webhook' || path === '/api/admin/webhook/test')"), httpApi.indexOf("if (path === '/api/admin/webhook' || path === '/api/admin/webhook/test')") + 1800);
  assert.ok(route.includes("if (s?.role !== 'admin') return sendJson(res, 401"), 'admin only');
  assert.ok(route.includes("sendEvent(") && route.includes('{ test: true, force: true }'));

  server.closeAllConnections();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
