// RP-41: even automatic split of eligible guests across groups. Pure and
// deterministic so the host can see a preview before anything is sent, and
// the same list can be checked for omissions and duplicates.
export interface Candidate {
  id: string;
  name: string;
  /** May speak in the main room. A listener is never moved. */
  canSpeak: boolean;
  /** Still in the waiting room / lobby: never moved. */
  waiting?: boolean;
  /** Host or assistant: never moved. */
  role?: string;
}

export interface PlanGroup {
  /** 1-based group number, matching the order groups are created in. */
  index: number;
  members: { id: string; name: string }[];
}

export interface Plan {
  groups: PlanGroup[];
  skipped: { id: string; name: string }[];
}

export function isEligible(c: Candidate): boolean {
  if (c.waiting) return false;
  if (c.role && c.role !== 'guest') return false;
  return c.canSpeak === true;
}

/** Round-robin in the order given: sizes differ by at most one, nobody is
 *  dropped and nobody appears twice. */
export function distribute(candidates: Candidate[], groupCount: number): Plan {
  const count = Math.max(0, Math.min(8, Math.floor(Number(groupCount) || 0)));
  const skipped = candidates.filter((c) => !isEligible(c)).map((c) => ({ id: c.id, name: c.name }));
  const pool = candidates.filter(isEligible);
  const groups: PlanGroup[] = Array.from({ length: Math.min(count, Math.max(1, pool.length)) }, (_, i) => ({ index: i + 1, members: [] }));
  if (!pool.length || count === 0) return { groups: [], skipped };
  const seen = new Set<string>();
  let turn = 0;
  for (const person of pool) {
    if (seen.has(person.id)) continue; // one seat per guest, even if the list repeats
    seen.add(person.id);
    groups[turn % groups.length].members.push({ id: person.id, name: person.name });
    turn++;
  }
  return { groups, skipped };
}

/** Checks a plan before it is applied: no duplicate, no ineligible guest, and
 *  every eligible guest is placed exactly once. */
export function verifyPlan(candidates: Candidate[], plan: Plan): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const eligibleIds = new Set(candidates.filter(isEligible).map((c) => c.id));
  const placed = new Map<string, number>();
  for (const group of plan.groups) {
    for (const member of group.members) {
      placed.set(member.id, (placed.get(member.id) ?? 0) + 1);
      if (!eligibleIds.has(member.id)) problems.push(`not-eligible:${member.id}`);
    }
  }
  for (const [id, times] of placed) if (times > 1) problems.push(`duplicate:${id}`);
  for (const id of eligibleIds) if (!placed.has(id)) problems.push(`missing:${id}`);
  const sizes = plan.groups.map((g) => g.members.length).filter((n) => n > 0);
  if (sizes.length && Math.max(...sizes) - Math.min(...sizes) > 1) problems.push('uneven');
  return { ok: problems.length === 0, problems };
}
