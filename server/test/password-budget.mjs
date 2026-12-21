import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'directory-budget-'));
process.env.DATA_DIR=dir;
const {passwordWork}=await import('../dist/owner.js');

test('completed valid logins leave room for others without clearing previous failures',async t=>{
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  assert.equal(await passwordWork(async()=>false),false);
  for(let i=0;i<12;i++) assert.equal(await passwordWork(async()=>true),true);
  for(let i=0;i<7;i++) assert.equal(await passwordWork(async()=>false),false);
  let ran=false;
  assert.equal(await passwordWork(async()=>{ran=true;return true;}),undefined);
  assert.equal(ran,false);
});
