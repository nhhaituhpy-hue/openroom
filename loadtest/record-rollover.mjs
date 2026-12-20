// Browser-side recording verification, for use with classroom-sim on an isolated dev server.
import assert from 'node:assert/strict';
const port=process.env.CONTROL_PORT||9440;
const call=async js=>{
  const data=await(await fetch(`http://127.0.0.1:${port}/eval`,{method:'POST',body:JSON.stringify({who:'host',js})})).json();
  assert.ok(data.ok,data.error);return data.result;
};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const count=()=>call(`(async()=>{const res=await fetch('/api/recordings');return (await res.json()).recordings.length})()`);
const click=id=>call(`document.getElementById('${id}').click()`);
if(await call(`!document.querySelector('#break-view').hidden`)){await click('break-resume');await delay(2500);}
if(await call(`document.querySelector('#cam-btn').classList.contains('off')`)){await click('cam-btn');await delay(2000);}
assert.ok(await call(`document.querySelector('video')?.videoWidth`));
const n=await count();
await click('record-btn');
assert.ok(await call(`document.getElementById('record-confirm').closest('dialog').open`));
await click('record-confirm');await delay(Number(process.env.TEST_WAIT||9000));
const during=await count();
await click('break-open');await click('break-confirm');await delay(3500);
const after=await count();
console.log({before:n,during,after});
assert.ok(during>n,'must upload before Stop');assert.ok(after>during,'must save tail on pause');
assert.equal(await call(`document.querySelectorAll('#video-grid video').length`),0);
assert.equal(await call(`document.querySelector('#record-btn').classList.contains('on')`),false);
console.log('PASS recording rotation and break finalization');
