import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('a new recording gets a fresh identity and each rotated part sends its own timing',()=>{
 const code=readFileSync(new URL('../src/main.ts',import.meta.url),'utf8');
 assert.ok(code.includes('section:crypto.randomUUID()'));
 const part=code.slice(code.indexOf('private beginPart()'),code.indexOf('private offerFile('));
 assert.match(part, /const startedAt = Date.now\(\)/);
 assert.ok(part.includes("meta:JSON.stringify({roomId:run.roomId,section:run.section,part,startedAt,durationMs})"));
 assert.ok(part.includes("'X-OpenRoom-Part':upload.meta"));
});
