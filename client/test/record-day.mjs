import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('use recording browser local day at each part start, not UTC, upload time or meeting start',async () => {
  const { partDay } = await import('../src/record-day.ts');
  const old = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    assert.equal(partDay(new Date('2026-12-31T16:59:59Z')), '2026-12-31');
    assert.equal(partDay(new Date('2026-12-31T17:00:00Z')), '2027-01-01');
    process.env.TZ = 'America/New_York';
    assert.equal(partDay(new Date('2027-01-01T00:01:00Z')), '2026-12-31');
    const src=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
    const part=src.slice(src.indexOf('private beginPart()'),src.indexOf('private offerFile('));
    assert.match(part.split('rec.onstop')[0], /const day = partDay\(/);
    assert.ok(part.includes('&day=${day}'));
  } finally { if(old===undefined) delete process.env.TZ; else process.env.TZ=old; }
});
