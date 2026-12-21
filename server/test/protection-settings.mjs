import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'protection-'));
process.env.DATA_DIR = dir;
after(() => fs.rmSync(dir, {recursive:true, force:true}));
const defaults = {revision:'initial', enabled:true, burst:20, roomLimit:120, retrySeconds:2,
  mode:'auto', provider:'altcha', siteKey:''};
const reload = () => import('../dist/protectionSettings.js?' + randomUUID());

test('initial settings need no provider, credentials or disk writes', async () => {
  const {readProtection, publicProtection} = await reload();
  assert.deepEqual(readProtection(), defaults);
  readProtection().enabled = false;
  assert.deepEqual(publicProtection(), {...defaults, hasSecret:false});
  assert.ok(!fs.readdirSync(dir).some(file => file.startsWith('protection-settings.')));
});

const siteKey = 'site_' + 'x'.repeat(17);
const secret = randomUUID();
const vault = path.join(dir, 'protection-settings.vault');
const key = path.join(dir, 'protection-settings.key');
const storage = {message:'storage'};

test('failed vault replacement rolls back only a newly created key and allows retry', async t => {
  const {saveProtection, readProtection, publicProtection} = await reload();
  t.after(() => { for (const file of [key,vault]) fs.rmSync(file, {force:true}); });
  const rename = fs.renameSync;
  const failVault = () => t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === vault) throw new Error('write failed');
    return rename(from, to);
  });
  const first = failVault();
  assert.throws(() => saveProtection(defaults), storage);
  first.mock.restore();
  assert.equal(fs.existsSync(key), false);
  assert.equal(fs.existsSync(vault), false);
  saveProtection({...defaults, mode:'always'});
  const saved = readProtection();
  const update = failVault();
  assert.throws(() => saveProtection({...saved, mode:'off'}), storage);
  update.mock.restore();
  assert.deepEqual(publicProtection(), {...saved, hasSecret:false});
  fs.unlinkSync(vault);
  const orphan = await reload();
  assert.throws(orphan.readProtection, storage);
  assert.throws(() => orphan.saveProtection(defaults), storage);
  assert.ok(fs.existsSync(key));
  fs.unlinkSync(key);
  assert.throws(orphan.publicProtection, storage); // removing the other half is not a reset
});

test('startup read failure recovers persisted limits before guest risk without per-join reads', async t => {
  const {saveProtection} = await reload();
  saveProtection({...defaults, burst:3, roomLimit:10});
  t.after(() => { for (const file of [key,vault]) fs.rmSync(file, {force:true}); });
  const {refreshAdmission, syncAdmission, requiresCheck} = await import('../dist/verifyGuest.js');
  const {guestRisk} = await import('../dist/protection.js');
  const open = fs.openSync;
  const fail = t.mock.method(fs, 'openSync', (file, ...args) => {
    if (file === vault) throw new Error('read failed');
    return open(file, ...args);
  });
  assert.throws(refreshAdmission, storage);
  fail.mock.restore();
  assert.doesNotThrow(() => syncAdmission());
  assert.ok(requiresCheck(false, false));
  const now = performance.now();
  t.mock.method(performance, 'now', () => now + 5001);
  syncAdmission();
  const reads = t.mock.method(fs, 'openSync');
  assert.equal(requiresCheck(false, false), false);
  const room = randomUUID();
  for (let i = 1; i <= 10; i++) {
    syncAdmission();
    assert.deepEqual(guestRisk(room), {allowed:true, suspicious:i >= 3});
  }
  assert.equal(guestRisk(room).allowed, false);
  assert.equal(reads.mock.callCount(), 0);
});

test('host shields report each storage transition once and recover the forced override', async t => {
  const {saveProtection} = await reload();
  saveProtection(defaults);
  t.after(() => { for (const file of [key,vault]) fs.rmSync(file, {force:true}); });
  const {publicProtection} = await import('../dist/protectionSettings.js');
  const {admissionEvents, syncAdmission} = await import('../dist/verifyGuest.js');
  const {RoomShield} = await import('../dist/roomShield.js');
  publicProtection();
  syncAdmission();
  const states = [];
  const shield = new RoomShield((event, state) => states.push({event, state}));
  const notify = () => shield.configure();
  admissionEvents.on('settings', notify);
  t.after(() => admissionEvents.off('settings', notify));
  assert.ok(shield.change(true, shield.state().revision));
  const forced = shield.state();
  states.length = 0;
  const bytes = fs.readFileSync(vault);
  fs.unlinkSync(vault);
  assert.throws(publicProtection, storage);
  const down = shield.state(); // a host may observe failure before the next poll
  syncAdmission();
  syncAdmission();
  assert.equal(down.unavailable, true);
  assert.equal(down.allowed, false);
  assert.equal(down.revision, forced.revision + 1);
  assert.equal(shield.change(false, down.revision), false);
  fs.writeFileSync(vault, bytes);
  const now = performance.now();
  t.mock.method(performance, 'now', () => now + 5001);
  syncAdmission(); // server's periodic refresh, without a join or admin write
  syncAdmission();
  const restored = {...forced, revision:down.revision + 1};
  assert.deepEqual(states, [down, restored].map(state => ({event:'protection:state', state})));
  assert.equal(shield.change(false, forced.revision), false);
  assert.ok(shield.state().active);
});

test('strict full update, site-bound secret rotation, stale rejection and private persistence', async () => {
  const {saveProtection, publicProtection, readProtection} = await reload();
  function invalid(body, field) {
    assert.throws(() => saveProtection(body), {message:'invalid-protection', field});
  }
  for (const body of [null, [], 1, 'a']) invalid(body, 'body');
  for (const field of Object.keys(defaults)) {
    const body = {...defaults};
    delete body[field];
    invalid(body, field);
  }
  for (const [field, values] of Object.entries({enabled:[1,'true'], burst:[2,201,3.5,'3'],
    roomLimit:[9,19,2001,120.1], retrySeconds:[0,61,1.5], mode:['sometimes'], provider:['other'],
    siteKey:[null,'x','a'.repeat(31),siteKey+'\n'], secret:['',undefined,secret+' ', 'x'.repeat(129)],
    clearSecret:[false,'true']})) {
    for (const value of values) invalid({...defaults,[field]:value}, field);
  }
  invalid({...defaults, hasSecret:true}, 'body');
  invalid({...defaults, provider:'turnstile'}, 'siteKey');
  invalid({...defaults, provider:'turnstile', siteKey}, 'secret');
  invalid({...defaults, secret}, 'siteKey');
  invalid({...defaults, siteKey, secret, clearSecret:true}, 'clearSecret');
  const input = {...defaults, provider:'turnstile', siteKey, secret, burst:3, roomLimit:10, retrySeconds:1};
  assert.equal(saveProtection(input), undefined);
  const {hasSecret, ...saved} = publicProtection();
  assert.ok(hasSecret && !('secret' in saved) && !JSON.stringify(saved).includes(secret));
  assert.notEqual(saved.revision, 'initial');
  assert.throws(() => saveProtection(input), {message:'stale-protection'});
  assert.ok((await reload()).readProtection().secret === secret);
  for (const file of [key,vault]) {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(file).includes(secret));
  }
  invalid({...saved, siteKey:siteKey+'a'}, 'secret');
  invalid({...saved, clearSecret:true}, 'secret');
  saveProtection({...saved, provider:'altcha', burst:200, roomLimit:2000, retrySeconds:60});
  assert.ok(readProtection().secret === secret);
  const replacement = randomUUID();
  saveProtection({...readProtection(), siteKey:siteKey+'a', secret:replacement});
  assert.ok(readProtection().secret === replacement);
  assert.throws(() => saveProtection(saved), {message:'stale-protection'});
  assert.ok(readProtection().secret === replacement);
  const {hasSecret: stored, ...clean} = publicProtection();
  assert.ok(stored);
  saveProtection({...clean, clearSecret:true, siteKey:''});
  assert.equal(publicProtection().hasSecret, false);
  assert.equal((await reload()).readProtection().secret, undefined);
});

test('joins use snapshots; admin reads/saves detect corruption immediately and invalidate cache', async t => {
  const {readProtection, publicProtection, saveProtection} = await reload();
  saveProtection({...readProtection(), mode:'always'});
  const snapshot = readProtection();
  const open = t.mock.method(fs, 'openSync');
  for (let i = 0; i < 100; i++) assert.deepEqual(readProtection(), snapshot);
  assert.equal(open.mock.callCount(), 0);
  open.mock.restore();
  const bytes = fs.readFileSync(vault);
  const damaged = Buffer.from(bytes);
  damaged[15] ^= 1;
  fs.writeFileSync(vault, damaged);
  assert.throws(publicProtection, storage);
  assert.throws(readProtection, storage);
  assert.throws(() => saveProtection(snapshot), storage);
  assert.ok(fs.readFileSync(vault).equals(damaged));
  assert.throws((await reload()).readProtection, storage);
  fs.writeFileSync(vault, bytes);
  assert.equal(publicProtection().revision, snapshot.revision);
  fs.unlinkSync(vault);
  assert.throws((await reload()).readProtection, storage);
  fs.writeFileSync(vault, bytes);
  const {store} = await import('../dist/store.js');
  store.data.admin.setupAt++;
  assert.throws(readProtection, storage);
  store.data.admin.setupAt--;
  fs.unlinkSync(key);
  assert.throws((await reload()).readProtection, storage);
  assert.throws(() => saveProtection(snapshot), storage);
  assert.ok(!fs.existsSync(key));
});
