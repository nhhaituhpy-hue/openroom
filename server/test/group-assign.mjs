import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { distribute, isEligible, verifyPlan } from '../dist/groupAssign.js';

// A fake roster: speakers, a listener, someone in the waiting room, the host.
const fake = [
  { id: 'g1', name: 'An', canSpeak: true },
  { id: 'g2', name: 'Bình', canSpeak: true },
  { id: 'g3', name: 'Chi', canSpeak: true },
  { id: 'g4', name: 'Dũng', canSpeak: false }, // listener
  { id: 'g5', name: 'Em', canSpeak: true, waiting: true }, // waiting room
  { id: 'g6', name: 'Phong', canSpeak: true },
  { id: 'h1', name: 'Host', canSpeak: true, role: 'host' },
  { id: 'g7', name: 'Giang', canSpeak: true },
];

const allMembers = (plan) => plan.groups.flatMap((g) => g.members.map((m) => m.id));

test('RP-41 an even split never drops or repeats an eligible guest, and never moves a listener or a waiting guest', () => {
  assert.equal(isEligible({ id: 'a', name: 'a', canSpeak: true }), true);
  assert.equal(isEligible({ id: 'a', name: 'a', canSpeak: false }), false);
  assert.equal(isEligible({ id: 'a', name: 'a', canSpeak: true, waiting: true }), false);
  assert.equal(isEligible({ id: 'a', name: 'a', canSpeak: true, role: 'host' }), false);

  for (const count of [1, 2, 3, 4, 8]) {
    const plan = distribute(fake, count);
    const ids = allMembers(plan);
    const eligible = fake.filter(isEligible).map((c) => c.id);
    assert.equal(ids.length, eligible.length, `count ${count}: everyone placed once`);
    assert.deepEqual([...ids].sort(), [...eligible].sort(), `count ${count}: no omission, no stranger`);
    assert.equal(new Set(ids).size, ids.length, `count ${count}: no duplicate`);
    const sizes = plan.groups.map((g) => g.members.length);
    assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `count ${count}: sizes differ by at most one (${sizes})`);
    assert.ok(!ids.includes('g4') && !ids.includes('g5') && !ids.includes('h1'), 'listener, waiting guest and host stay put');
    assert.deepEqual(plan.skipped.map((s) => s.id).sort(), ['g4', 'g5', 'h1']);
    assert.equal(verifyPlan(fake, plan).ok, true, `count ${count}: the plan verifies`);
  }
  // a concrete preview: 5 eligible guests over 2 groups → 3 + 2 in the order given
  const two = distribute(fake, 2);
  assert.deepEqual(two.groups.map((g) => g.members.map((m) => m.name)), [['An', 'Chi', 'Giang'], ['Bình', 'Phong']]);
  // more groups than guests: one guest each, empty groups are not created
  const many = distribute(fake, 8);
  assert.equal(many.groups.length, 5);
  assert.ok(many.groups.every((g) => g.members.length === 1));
  // bounds and odd input
  assert.deepEqual(distribute(fake, 0), { groups: [], skipped: distribute(fake, 0).skipped });
  assert.deepEqual(distribute([], 3), { groups: [], skipped: [] });
  assert.equal(distribute(fake, 99).groups.length, 5, 'never more than 8 groups and never more than guests');
  assert.equal(distribute(fake, '2').groups.length, 2);
  assert.equal(distribute(fake, Number.NaN).groups.length, 0);
  // a repeated entry in the input list does not create a second seat
  const withDup = [...fake, { id: 'g1', name: 'An', canSpeak: true }];
  const dupPlan = distribute(withDup, 2);
  assert.equal(allMembers(dupPlan).filter((id) => id === 'g1').length, 1);
  // deterministic: the same list and count give the same preview
  assert.deepEqual(distribute(fake, 3), distribute(fake, 3));
});

test('RP-41 the verifier catches a tampered plan', () => {
  const plan = distribute(fake, 2);
  const missing = { groups: [plan.groups[0]], skipped: plan.skipped };
  assert.ok(verifyPlan(fake, missing).problems.some((p) => p.startsWith('missing:')));
  const dup = { groups: [{ index: 1, members: [...plan.groups[0].members, plan.groups[1].members[0]] }, plan.groups[1]], skipped: [] };
  assert.ok(verifyPlan(fake, dup).problems.some((p) => p.startsWith('duplicate:')));
  const bad = { groups: [{ index: 1, members: [...plan.groups[0].members, { id: 'g4', name: 'Dũng' }] }, plan.groups[1]], skipped: [] };
  assert.ok(verifyPlan(fake, bad).problems.some((p) => p === 'not-eligible:g4'), 'a listener is never in a plan');
  const uneven = { groups: [{ index: 1, members: [...plan.groups[0].members, plan.groups[1].members[0]] }, { index: 2, members: plan.groups[1].members.slice(1) }], skipped: [] };
  assert.ok(verifyPlan(fake, uneven).problems.includes('uneven'));
  // the module is pure: no I/O, no clock, no randomness
  const src = readFileSync(new URL('../src/groupAssign.ts', import.meta.url), 'utf8');
  assert.ok(!/Math\.random|Date\.now|new Date|fetch\s*\(|fs\.|store\./.test(src));
});

test('RP-41 the preview has no side effects and only the host can apply, always by invitation', () => {
  const src = readFileSync(new URL('../src/signaling/signalingServer.ts', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('// RP-41: an even split with a preview'), src.indexOf("socket.on('groups:end'"));
  assert.ok(block.includes("socket.on('groups:auto'") && block.includes("socket.on('groups:apply'"));
  assert.equal((block.match(/if \(peer\.role !== 'host' \|\| roomId !== mainRoomId\) return ack\?\.\(\{ error: 'forbidden' \}\)/g) ?? []).length, 2, 'both are host-only');
  assert.equal((block.match(/if \(block\) return ack\?\.\(\{ error: block \}\)/g) ?? []).length, 2, 'both honour the guards');
  const auto = block.slice(0, block.indexOf("socket.on('groups:apply'"));
  assert.ok(!auto.includes('registry.create') && !auto.includes('emit('), 'the preview creates nothing and sends nothing');
  assert.ok(block.includes('if (!verifyPlan(list, plan).ok) return ack?.({ error: \'invalid-plan\' })'), 'a plan is verified before it is applied');
  assert.ok(block.includes("io.to(member.id).emit('group:invite'"), 'guests are invited, never moved without confirming');
  assert.ok(block.includes("const groupCandidates = (): Candidate[] =>") && block.includes('canSpeak: p.canSpeak'), 'eligibility comes from the live roster');
  const client = readFileSync(new URL('../../client/src/main.ts', import.meta.url), 'utf8');
  assert.ok(client.includes("this.socket.emit('groups:auto'") && client.includes("this.socket.emit('groups:apply'"));
  assert.ok(client.includes("apply.textContent = t('group.apply')"), 'the preview has its own Apply button');
});
