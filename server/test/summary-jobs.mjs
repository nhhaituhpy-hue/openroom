import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createSummaryJobs } from '../dist/summaryJobs.js';

function recording(id, part, sessionId) {
  return { id, part, sessionId, size: 75, uploadedAt: 123, roomName: 'Same name', fileName: 'private.webm' };
}
function fixture(t, process) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'summary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'jobs');
  const records = [recording('b', 2, 'run'), recording('run'), recording('a', 1, 'run')];
  const settings = { revision: 's1', enabled: true, maxMinutes: 10 };
  const deps = { directory, records: () => records, settings: () => settings, process };
  const jobs = createSummaryJobs(deps);
  const body = (id = 'a', partIds = ['a', 'b']) => ({ revision: jobs.get(id).revision,
    settingsRevision: settings.revision, partIds, consent: true, kind: 'lesson', language: 'vi' });
  return { jobs, body, directory, records, settings, deps };
}
const allowed = () => true;

test('group by run, not names or a colliding legacy id; use part one as the only handle', t => {
  const { jobs, records } = fixture(t);
  const state = jobs.get('a');
  assert.ok(state.revision);
  assert.deepEqual(state, { status: 'none', total: 2, completed: 0, revision: state.revision });
  records.reverse();
  assert.deepEqual(jobs.get('a'), state);
  assert.equal(jobs.get('run').total, 1);
  for (const id of ['b', 'unknown', '../a']) assert.throws(() => jobs.get(id), /^Error: unavailable$/);
  for (const n of [1, 3, undefined]) {
    records.find(r => r.id === 'b').part = n;
    assert.throws(() => jobs.get('a'), /^Error: incomplete$/);
  }
});

test('one ordered run saves only the private result, with progress and stale replay protection', async t => {
  let calls = 0;
  let seen;
  const gate = Promise.withResolvers();
  const { jobs, body, directory, deps } = fixture(t, async (parts, kind, language, signal, progress, guard) => {
    calls++;
    guard();
    seen = [parts.map(r => r.id), kind, language, signal.aborted];
    progress(1);
    return gate.promise;
  });
  const request = body();
  const started = jobs.start('a', request, allowed);
  assert.equal(started.status, 'running');
  assert.notEqual(started.revision, request.revision);
  request.language = 'en';
  await tick();
  assert.deepEqual(seen, [['a', 'b'], 'lesson', 'vi', false]);
  assert.deepEqual(jobs.get('a'), { ...started, completed: 1 });
  assert.throws(() => jobs.start('a', body(), allowed), /^Error: busy$/);
  gate.resolve('Nội dung');
  await tick();
  const result = jobs.get('a');
  assert.equal(result.status, 'complete');
  assert.equal(result.completed, 2);
  assert.notEqual(result.revision, started.revision);
  assert.ok(result.summary.createdAt > 0);
  assert.deepEqual(result.summary, { text: 'Nội dung', createdAt: result.summary.createdAt, kind: 'lesson', language: 'vi' });
  assert.deepEqual(createSummaryJobs(deps).get('a'), result);
  assert.throws(() => jobs.start('a', request, allowed), /^Error: stale$/);
  assert.equal(calls, 1);
  assert.equal(fs.statSync(directory).mode & 0o777, 0o700);
  const files = fs.readdirSync(directory);
  assert.equal(files.length, 1);
  const file = path.join(directory, files[0]);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const persisted = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(persisted, /Same name|private.webm|transcript|partIds/);
  assert.match(persisted, /Nội dung/);
});

test('refuse unconsented, stale, extra, oversized or over-budget inputs before any processing', async t => {
  let calls = 0;
  const { jobs, body, records, settings } = fixture(t, async () => { calls++; return 'ok'; });
  const request = body();
  const reject = (changes, code) => assert.throws(() => jobs.start('a', { ...request, ...changes }, allowed), { message: code });
  for (const consent of [false, 'true', undefined]) reject({ consent }, 'consent');
  for (const changes of [{ kind: 'blog' }, { language: 'es' }, { path: 'other' }, { partIds: 'a' },
    { partIds: Array(481).fill('a') }, { partIds: ['a', 'x'.repeat(257)] }]) reject(changes, 'invalid');
  for (const partIds of [['b', 'a'], ['a'], ['a', 'a'], ['a', 'run']]) reject({ partIds }, 'stale');
  reject({ settingsRevision: 's0' }, 'stale');
  assert.throws(() => jobs.start('a', request, () => false), /^Error: stale$/);
  settings.enabled = false;
  reject({}, 'disabled');
  settings.enabled = true;
  records[0].durationMs = 600001; // the other part has unknown duration
  assert.throws(() => jobs.start('a', body(), allowed), /^Error: duration$/);
  records[0].durationMs = 1;
  records[2].durationMs = 600000;
  assert.throws(() => jobs.start('a', body(), allowed), /^Error: duration$/);
  records.push(...Array.from({ length: 479 }, (_, i) => recording(`p${i}`, i + 3, 'run')));
  assert.throws(() => jobs.start('a', request, allowed), /^Error: duration$/);
  await tick();
  assert.equal(calls, 0);
});

test('cancel aborts, holds the process-wide slot until settlement and fences late writes after remove', async t => {
  let signal, progress;
  const gate = Promise.withResolvers();
  const { jobs, body, directory } = fixture(t, async (_p, _k, _l, s, report) => {
    signal = s;
    progress = report;
    return gate.promise;
  });
  const other = fixture(t, async () => 'other');
  const request = body();
  const { revision } = jobs.start('a', request, allowed);
  await tick();
  assert.throws(() => jobs.cancel('a', { revision: request.revision }), /^Error: stale$/);
  assert.equal(signal.aborted, false);
  const cancelled = jobs.cancel('a', { revision });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(signal.aborted, true);
  assert.throws(() => jobs.remove('a', { revision }), /^Error: stale$/);
  const removed = jobs.remove('a', { revision: cancelled.revision });
  assert.equal(removed.status, 'none');
  assert.notEqual(removed.revision, request.revision);
  assert.throws(() => other.jobs.start('run', other.body('run', ['run']), allowed), /^Error: busy$/);
  gate.resolve('too late');
  await tick();
  assert.throws(() => progress(2), /^Error: stale$/);
  assert.deepEqual(jobs.get('a'), removed);
  assert.deepEqual(fs.readdirSync(directory), []);
  other.jobs.start('run', other.body('run', ['run']), allowed);
  await tick();
  assert.equal(other.jobs.get('run').summary.text, 'other');
});

test('cold start marks interrupted, preserves the previous result and never retries', async t => {
  let calls = 0;
  const gate = Promise.withResolvers();
  const { jobs, body, directory, deps } = fixture(t, async () => ++calls === 1 ? 'original' : gate.promise);
  jobs.start('a', body(), allowed);
  await tick();
  const running = jobs.start('a', body(), allowed);
  await tick();
  const copy = directory + '-restart';
  fs.cpSync(directory, copy, { recursive: true });
  jobs.cancel('a', { revision: running.revision });
  gate.resolve('late');
  await tick();
  const restarted = createSummaryJobs({ ...deps, directory: copy });
  restarted.prune();
  const state = restarted.get('a');
  assert.equal(state.status, 'failed');
  assert.equal(state.error, 'interrupted');
  assert.equal(state.summary.text, 'original');
  assert.notEqual(state.revision, running.revision);
  assert.deepEqual(createSummaryJobs({ ...deps, directory: copy }).get('a'), state);
  assert.equal(calls, 2);
});

test('Drive release retains private results; registry edits purge even during regeneration', async t => {
  const gate = Promise.withResolvers();
  let signal, calls = 0;
  const { jobs, body, directory, records } = fixture(t, async (_p, _k, _l, s) => {
    signal = s;
    return ++calls === 1 ? 'retained' : gate.promise;
  });
  jobs.start('a', body(), allowed);
  await tick();
  const first = jobs.get('a');
  Object.assign(records[0], { driveId: 'verified', export: { state: 'verified' }, local: false });
  const file = path.join(directory, fs.readdirSync(directory)[0]);
  fs.copyFileSync(file, `${file}.${crypto.randomUUID()}.tmp`);
  jobs.prune();
  assert.deepEqual(jobs.get('a'), first);
  assert.deepEqual(fs.readdirSync(directory), [path.basename(file)]);
  jobs.start('a', body(), allowed);
  await tick();
  records.push(recording('c', 3, 'run'));
  jobs.prune();
  assert.equal(signal.aborted, true);
  gate.resolve('late');
  await tick();
  assert.deepEqual(fs.readdirSync(directory), []);
  assert.equal(jobs.get('a').status, 'none');
  jobs.start('a', body('a', ['a', 'b', 'c']), allowed);
  await tick();
  records.splice(0, 1);
  jobs.prune();
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('without an intervening sweep the final guard still purges a vanished recording', async t => {
  const gate = Promise.withResolvers();
  const { jobs, body, directory, records } = fixture(t, async () => gate.promise);
  jobs.start('a', body(), allowed);
  await tick();
  records.length = 0;
  gate.resolve('lost');
  await tick();
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('revocation before dispatch, between operations or at save is terminal even if later reversed', async t => {
  for (const stage of ['dispatch', 'guard', 'save', 'prune']) {
    let allowedNow = true, calls = 0, guard, signal;
    const gate = Promise.withResolvers();
    const { jobs, body, settings } = fixture(t, async (_p, _k, _l, s, _progress, check) => {
      calls++;
      guard = check;
      signal = s;
      return gate.promise;
    });
    jobs.start('a', body(), () => allowedNow);
    if (stage !== 'dispatch') await tick();
    if (stage === 'guard') {
      allowedNow = false;
      assert.throws(guard, /^Error: stale$/);
      allowedNow = true;
      assert.equal(signal.aborted, true);
    } else if (stage === 'prune') {
      settings.revision = 's2';
      jobs.prune();
      assert.equal(signal.aborted, true);
    } else settings.enabled = false;
    gate.resolve('private');
    await tick();
    assert.equal(calls, stage === 'dispatch' ? 0 : 1);
    const state = jobs.get('a');
    assert.equal(state.error, 'stale');
    assert.equal(state.summary, undefined);
  }
});

test('failed regeneration retains the result, not provider payloads or unbounded output, with no retries', async t => {
  let calls = 0;
  let outcome;
  const { jobs, body, directory } = fixture(t, async () => {
    calls++;
    if (outcome instanceof Error) throw outcome;
    return outcome;
  });
  outcome = 'previous';
  jobs.start('a', body(), allowed);
  await tick();
  const summary = jobs.get('a').summary;
  let attempts = 1;
  for (const message of ['private transcript or secret', 'quota', 'audio', 'silence', 'credentials', 'source',
    'interrupted', 'duration', 'provider', 'stale', 'storage', 'timeout', '', 'x'.repeat(64001)]) {
    outcome = message.length > 64 || !message ? message : new Error(message);
    jobs.start('a', body(), allowed);
    await tick();
    jobs.prune();
    const state = jobs.get('a');
    assert.equal(state.status, 'failed');
    assert.deepEqual(state.summary, summary);
    assert.equal(state.error, message && message.length <= 64 && !message.includes(' ') ? message : 'provider');
    assert.equal(calls, ++attempts);
    for (const name of fs.readdirSync(directory)) {
      assert.doesNotMatch(fs.readFileSync(path.join(directory, name), 'utf8'), /transcript|secret|x{100}/);
    }
  }
});

test('a deleted or damaged checkpoint cannot be silently recreated or followed during processing', async t => {
  for (const change of ['symlink', 'remove', 'corrupt']) {
    const gate = Promise.withResolvers();
    const { jobs, body, directory } = fixture(t, async () => gate.promise);
    jobs.start('a', body(), allowed);
    await tick();
    const file = path.join(directory, fs.readdirSync(directory)[0]);
    const other = `${directory}-unrelated`;
    fs.writeFileSync(other, 'untouched');
    fs.unlinkSync(file);
    if (change === 'symlink') fs.symlinkSync(other, file);
    if (change === 'corrupt') fs.writeFileSync(file, 'damage');
    gate.resolve('must not be saved');
    await tick();
    assert.equal(fs.readFileSync(other, 'utf8'), 'untouched');
    if (change === 'remove') assert.equal(jobs.get('a').status, 'none');
    else assert.throws(() => jobs.get('a'), /^Error: storage$/);
  }
});

test('one corrupt orphan cannot prevent erasure of other recordings; sweep only owned names', async t => {
  const { jobs, body, directory, records } = fixture(t, async () => 'private');
  jobs.start('a', body(), allowed);
  await tick();
  records.length = 0;
  const invalid = `${'0'.repeat(64)}.summary.json`;
  fs.mkdirSync(path.join(directory, invalid));
  fs.writeFileSync(path.join(directory, 'unrelated.json'), 'stay');
  assert.throws(() => jobs.prune(), /^Error: storage$/);
  assert.deepEqual(fs.readdirSync(directory).sort(), [invalid, 'unrelated.json']);
});

test('a guard that cannot verify settings aborts permanently and never publishes a late result', async t => {
  const gate = Promise.withResolvers();
  let guard, signal;
  const { jobs, body, deps, settings } = fixture(t, async (_p, _k, _l, s, _progress, check) => {
    guard = check;
    signal = s;
    return gate.promise;
  });
  jobs.start('a', body(), allowed);
  await tick();
  deps.settings = () => { throw new Error('private vault detail'); };
  assert.throws(guard, /^Error: storage$/);
  deps.settings = () => settings;
  gate.resolve('too late');
  await tick();
  assert.equal(signal.aborted, true);
  assert.equal(jobs.get('a').error, 'storage');
  assert.equal(jobs.get('a').summary, undefined);
});

test('ambiguous registry IDs across runs and numbered legacy fragments are not complete', t => {
  const { jobs, records } = fixture(t);
  records.push(recording('b', 1, 'another'));
  assert.throws(() => jobs.get('a'), /^Error: incomplete$/);
  records.pop();
  records[1].part = 3;
  assert.throws(() => jobs.get('run'), /^Error: incomplete$/);
});

test('a misplaced private file cannot disclose another run’s result', async t => {
  const { jobs, body, directory, records } = fixture(t, async parts => parts[0].id);
  jobs.start('run', body('run', ['run']), allowed);
  await tick();
  const first = fs.readdirSync(directory)[0];
  records.push(recording('old'));
  jobs.start('old', body('old', ['old']), allowed);
  await tick();
  const second = fs.readdirSync(directory).find(n => n !== first);
  fs.copyFileSync(path.join(directory, first), path.join(directory, second));
  assert.throws(() => jobs.get('old'), /^Error: storage$/);
});

test('removal while the last authorization check runs wins over a late completion', async t => {
  const gate = Promise.withResolvers();
  const { jobs, body, directory } = fixture(t, async () => gate.promise);
  let erase = false;
  const { revision } = jobs.start('a', body(), () => {
    if (erase) jobs.remove('a', { revision });
    return true;
  });
  await tick();
  erase = true;
  gate.resolve('too late');
  await tick();
  assert.deepEqual(fs.readdirSync(directory), []);
});
