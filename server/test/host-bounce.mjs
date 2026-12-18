import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'or-bounce-'));
const s=await import('../dist/sessions.js');
const id='test';
let now=Date.now();Date.now=()=>now;
try {
 s.createMeeting(id,'x','Demo','demo@example.org');
 s.start(id);now+=10000;s.stop(id);now+=8000;s.start(id);
 assert.equal(s.status(id).round,1,'short reload is not a new sitting');
 assert.equal(s.status(id).elapsed,10000);
 now+=10000;s.pause(id,null);now+=3000;s.resume(id);
 assert.equal(s.status(id).round,2,'explicit break is a new sitting');
 assert.equal(s.status(id).elapsed,20000);console.log('PASS host reconnect and explicit break');
}finally{fs.rmSync(process.env.DATA_DIR,{recursive:true,force:true})}
