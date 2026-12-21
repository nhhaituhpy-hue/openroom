import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as ai from '../src/ai-client.ts';

const config = { revision: 'cfg-1', enabled: true, hasKey: true, language: 'vi', maxMinutes: 120,
  transcriptionModel: 'gpt-transcribe', summaryModel: 'gpt-5.4-mini' };
test('settings change is explicit, revision-bound and never resends the stored key or public flags', async t => {
  assert.equal(typeof ai.saveSettings, 'function');
  const results = [config, { ...config, enabled:false, hasKey:false }, config];
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(results.shift()));
  const { hasKey, ...body } = config;
  assert.deepEqual(await ai.saveSettings(config, '', false), config);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/admin/ai');
  assert.equal(options.method, 'PUT');
  assert.deepEqual(JSON.parse(options.body), body);
  await ai.saveSettings({ ...config, enabled: false }, '', true);
  assert.deepEqual(JSON.parse(fetch.mock.calls[1].arguments[1].body), { ...body, enabled: false, removeKey: true });
  const key = 'sk-' + '_'.repeat(20);
  await ai.saveSettings(config, key, false);
  assert.deepEqual(JSON.parse(fetch.mock.calls[2].arguments[1].body), { ...body, apiKey: key });
  for (const args of [[config, '', true], [{ ...config, summaryModel: 'unknown' }, '', false], [{...config, hasKey: false}, '', false], [config, 'sk-short', false],
    [config, key + ' ', false], [config, key.repeat(26), false], ...[0, 481, 2.2].map(maxMinutes => [{ ...config, maxMinutes }, '', false])]) {
    await assert.rejects(ai.saveSettings(...args));
  }
  assert.equal(fetch.mock.callCount(), 3);
});

const empty = { status: 'none', revision: 'r1', completed: 0, total: 0 };
const running = { ...empty, status: 'running', revision: 'r2', total: 2 };
const done = { ...running, status: 'complete', revision: 'r3', completed: 2,
  summary: { text: '# Ý chính\n- Tóm tắt', createdAt: 1750000000000, kind: 'lesson', language: 'vi' } };
const ids = ['first #1', 'second'];
const draft = { kind: 'lesson', language: 'vi', consent: true, settingsRevision: config.revision, partIds: ids, revision: 'r1' };

test('summary actions send exact ordered ids and revisions only on consent; rejected responses never look successful', async t => {
  assert.equal(typeof ai.summaryRequest, 'function');
  const replies = [Response.json(empty), Response.json(running, { status: 202 }), Response.json({ ...running, status: 'cancelled' }),
    Response.json(done), Response.json(empty), Response.json({ error: 'stale' }, {status:409}), Response.json(done, {status:401}),
    Response.json({ ...done, completed: 3 }), Response.json({ ...done, summary: undefined }), Response.json({error:'raw data'}, {status:502})];
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const signal = new AbortController().signal;
  const call = (action, body) => ai.summaryRequest(ids[0], signal, action, body);
  for (const bad of [{ consent: false }, { partIds: ids.slice(1) }, { settingsRevision: '' }, { revision: '' }]) {
    await assert.rejects(call('start', { ...draft, ...bad }));
  }
  await assert.rejects(ai.summaryRequest('..', signal));
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await call(), empty);
  assert.deepEqual(await call('start', draft), running);
  assert.equal((await call('cancel', { revision:'r2' })).status, 'cancelled');
  assert.deepEqual(await call(), done);
  assert.deepEqual(await call('delete', { revision:'r3' }), empty);
  for (const error of ['stale','unauthorized','unconfirmed','unconfirmed','unconfirmed']) await assert.rejects(call(), { message: error });
  for (const { arguments: [url, options] } of fetch.mock.calls) {
    assert.equal(url, '/api/admin/summaries/first%20%231' + (options.method === 'POST' ? '/cancel' : ''));
    assert.equal(options.headers['X-OpenRoom'], '1');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.signal, signal);
  }
  assert.deepEqual(fetch.mock.calls.slice(0,5).map(({ arguments: [,o] }) => [o.method, o.body && JSON.parse(o.body)]),
    [['GET',undefined], ['PUT',draft], ['POST',{ revision:'r2' }], ['GET',undefined], ['DELETE',{ revision:'r3' }]]);
});

test('export keeps headings and lists, not raw HTML, images, active links or invisible direction overrides', () => {
  assert.equal(typeof ai.markdown, 'function');
  assert.equal(ai.markdown(done.summary.text), done.summary.text);
  const output = ai.markdown('# Test\n![image](https://example.com)\n<img src=x>\n[click](javascript:alert(1))\u202e');
  assert.doesNotMatch(output, /<|>|!\[|\]\(|\u202e/);
  assert.match(output, /# Test/);
});

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('admin forms have visible bilingual examples, costs and consent; settings are reachable from a recording', () => {
  const html = read('admin.html');
  const messages = read('src/i18n.ts').split('  vi: {');
  for (const id of ['ai-key','ai-enabled','ai-remove','ai-language','ai-model','ai-minutes','summary-kind','summary-language','summary-consent']) {
    assert.ok(html.includes(`for="${id}"`), id);
    assert.ok(html.includes(`aria-describedby="${id}-example"`), id);
    assert.ok(html.includes(`id="${id}-example"`), id);
  }
  for (const model of ['gpt-transcribe', 'gpt-5.4-mini', 'gpt-5.5']) assert.ok(html.includes(model));
  for (const [index, bundle] of messages.entries()) {
    assert.match(bundle, index ? /'ai.cost': .*OpenAI.*phí/ : /'ai.cost': .*OpenAI.*charg/);
    assert.match(bundle, index ? /'ai.agree': .*đồng ý/ : /'ai.agree': .*permission/);
  }
  assert.ok(html.includes('id="summary-settings"'));
  assert.ok(!read('home.html').includes('ai-settings'));
  assert.ok(!read('index.html').includes('summary-consent'));
});

// Exercise the bundled UI with only network, DOM and timers replaced.
async function fixture(t, locale='en') {
  assert.ok(read('src/admin.ts').includes('initAi('), 'admin must mount AI controls');
  const { build } = await import('vite');
  const { fileURLToPath } = await import('node:url');
  const [bundle] = await build({ root:fileURLToPath(new URL('..',import.meta.url)), configFile:false, envFile:false, logLevel:'silent',
    build:{ write:false, lib:{ entry:'src/ai.ts', formats:['es'] } } });
  const code = bundle.output.find(item => item.type === 'chunk').code;
  const elements = new Map(), timers = new Map(), events = {}, replies = [], calls = [];
  const element = id => ({ id, parentElement:{}, value:'', checked:false, open:false, hidden:false, disabled:false, textContent:'', dataset:{},
    showModal() { this.open = true; }, close() { this.open = false; this.onclose?.(); },
    setAttribute(k,v) { this[k]=v; }, focus() { document.activeElement=this; }, scrollIntoView(){}, insertAdjacentHTML(){},
    querySelectorAll() { return []; }, addEventListener(event,fn) { this['on'+event]=fn; },
    click() { if (!this.disabled) this.onclick?.({preventDefault(){}}); },
  });
  const get = id => { if (!elements.has(id)) elements.set(id,element(id)); return elements.get(id); };
  const addEventListener = (key, fn) => { events[key]=fn; };
  let n=0, expired=false;
  for (const [key,value] of Object.entries({ localStorage:{ getItem:()=> locale }, document:{getElementById:get, createElement:element, addEventListener, querySelectorAll:()=>[]},
    window:{ addEventListener, setTimeout(fn){timers.set(++n,fn);return n;}, clearTimeout(id){timers.delete(id);} },
  })) {
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{ value,configurable:true });
    t.after(()=>{ if(old) Object.defineProperty(globalThis,key,old); else delete globalThis[key]; });
  }
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    calls.push([path,options.method,options.body && JSON.parse(options.body)]);
    const next = await replies.shift();
    assert.ok(next,'unexpected request');
    return next instanceof Response ? next : Response.json(next);
  });
  const { initAi } = await import(`data:text/javascript;base64,${Buffer.from(code + `\n// ${locale}`).toString('base64')}`);
  const ui=initAi(String,()=>{ expired=true; ui.clear(); });
  ui.show();
  const open=ui.button({ key:'run', parts:ids.map((id,i)=>({ id,part:i+1,roomName:'Sample',durationMs:30000,uploadedAt:100,local:!i,driveId:i?'other':undefined })) });
  return { get, calls, replies, open, timers, ui, events, expired:()=>expired };
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('summary badges follow the ordered parts, not just the first ID or the storage location', async t => {
  const { open, get, replies, ui } = await fixture(t);
  replies.push(config, done);
  open.click(); await tick(); get('summary-close').click();
  const parts = ids.map((id, i) => ({ id, part:i+1, uploadedAt:100, durationMs:30000, local:false, driveId:'verified' }));
  const label = parts => ui.button({ key:'run', parts }).textContent;
  assert.match(label(parts), /Summary ready/);
  assert.equal(label(parts.slice(0, 1)), 'AI summary');
  assert.equal(label(parts), 'AI summary');
});

test('a late poll cannot restore the ready badge after another part is replaced', async t => {
  const { open, get, replies, timers, ui } = await fixture(t);
  replies.push(config, running);
  open.click(); await tick(); get('summary-close').click();
  const held = Promise.withResolvers(); replies.push(held.promise);
  const [poll] = timers.values(); timers.clear();
  const pending = poll();
  const changed = { key:'run', parts:[{ id:ids[0], part:1 }, { id:'replacement', part:2 }] };
  const replacement = ui.button(changed);
  document.querySelectorAll = () => [replacement];
  held.resolve(done); await pending;
  assert.equal(replacement.textContent, 'AI summary');
  assert.equal(timers.size, 0);
});

test('a library redraw during an initial read cannot label the changed session with old notes', async t => {
  const { open, replies, ui } = await fixture(t);
  const held = Promise.withResolvers(); replies.push(config, held.promise);
  open.click();
  const current = ui.button({ key:'run', parts:[{ id:ids[0], part:1 }] });
  document.querySelectorAll = () => [current];
  held.resolve(done); await tick();
  assert.equal(current.textContent, 'AI summary');
});

test('a changed session waits for an outstanding write but never polls its stale result', async t => {
  const { open, replies, ui, get, timers } = await fixture(t);
  replies.push(config, empty); open.click(); await tick();
  const held = Promise.withResolvers(); replies.push(held.promise);
  get('summary-consent').checked = true;
  get('summary-start').click();
  const current = ui.button({ key:'run', parts:[{ id:ids[0], part:1 }] });
  document.querySelectorAll = () => [current];
  get('summary-close').click();
  assert.equal(get('summary-dialog').open, true);
  held.resolve(running); await tick();
  assert.equal(timers.size, 0);
  assert.equal(current.textContent, 'AI summary');
  assert.equal(get('summary-refresh').hidden, false);
});

test('settings load lazily; validate and lock submissions, remove only with disable, and discard late reads', async t => {
  const { get, calls, replies, ui }=await fixture(t);
  assert.equal(calls.length,0);
  replies.push(config);
  get('ai-edit').click(); await tick();
  assert.equal(get('ai-key').value,'');
  assert.equal(get('ai-minutes').value,'120');
  const submit=()=>get('ai-form').onsubmit({preventDefault(){}});
  get('ai-minutes').value='481';submit();
  assert.equal(document.activeElement,get('ai-minutes'));
  assert.equal(calls.length,1);
  get('ai-minutes').value='120';get('ai-key').value='sk-short';submit();
  assert.equal(document.activeElement,get('ai-key'));
  const remove=get('ai-remove'); remove.checked=true; remove.onchange();
  assert.equal(get('ai-key').value,'');
  assert.equal(get('ai-enabled').checked,false);
  replies.push({...config,enabled:false,hasKey:false});submit();submit();await tick();
  assert.equal(calls.length,2);assert.equal(calls[1][2].removeKey,true);
  assert.equal(get('ai-form').hidden,true);
  const late=Promise.withResolvers(); replies.push(late.promise);get('ai-edit').click();ui.clear();
  late.resolve(config);await tick();
  assert.equal(get('ai-settings').hidden,true);assert.equal(get('ai-form').hidden,true);
});

test('opening is read-only; explicit consent starts once, background polling stops at completion, regeneration and deletion require confirmation', async t => {
  const { open, get, calls, replies, timers }=await fixture(t);
  const click=id=>get('summary-'+id).click();
  replies.push(config,empty);open.click();await tick();
  assert.deepEqual(calls.map(([path])=>path),['/api/admin/ai','/api/admin/summaries/first%20%231']);
  assert.equal(timers.size,0);
  assert.equal(get('summary-options').hidden,false);
  click('start');assert.equal(calls.length,2);
  get('summary-kind').value='lesson';get('summary-consent').checked=true;
  replies.push(running);click('start');click('start');await tick();
  assert.equal(calls.length,3);assert.deepEqual(calls[2].slice(1),['PUT',draft]);
  assert.equal(get('summary-running').hidden,false);assert.equal(timers.size,1);
  click('close');assert.equal(get('summary-dialog').open,false);
  replies.push(done);const poll=[...timers.values()][0];timers.clear();poll();await tick();
  assert.equal(timers.size,0);assert.equal(get('summary-text').textContent,'');
  replies.push(config,done);open.click();await tick();
  assert.equal(get('summary-text').textContent,done.summary.text);
  assert.equal(get('summary-options').hidden,true);
  click('regenerate');assert.equal(get('summary-consent').checked,false);click('start');
  assert.equal(calls.length,6);click('back');
  click('delete');assert.equal(document.activeElement,get('summary-keep'));click('keep');
  assert.equal(calls.length,6);click('delete');replies.push(empty);click('confirm');await tick();
  assert.deepEqual(calls[6].slice(1),['DELETE',{revision:'r3'}]);
  assert.equal(get('summary-text').textContent,'');
});

test('cancel wins over a late poll; stale writes block another attempt, revoked access clears the dialog', async t => {
  const { open, get, calls, replies, timers, expired }=await fixture(t);
  replies.push(config,running);open.click();await tick();
  assert.equal(timers.size,1);
  const held=Promise.withResolvers();replies.push(held.promise, { ...running,status:'cancelled',revision:'cancelled' });
  const poll=[...timers.values()][0];timers.clear();poll();
  get('summary-cancel').click();await tick();held.resolve(done);await tick();
  assert.deepEqual(calls.at(-1),['/api/admin/summaries/first%20%231/cancel','POST',{revision:'r2'}]);
  assert.equal(timers.size,0);assert.equal(get('summary-text').textContent,'');
  replies.push(Response.json({error:'stale'},{status:409}));
  get('summary-consent').checked=true;get('summary-start').click();await tick();
  assert.equal(get('summary-refresh').hidden,false);assert.equal(get('summary-options').hidden,true);
  assert.equal(get('summary-consent').checked,false);
  replies.push(config,Response.json({error:'unauthorized'},{status:401}));get('summary-refresh').click();await tick();
  assert.equal(expired(),true);assert.equal(get('summary-dialog').open,false);
});

test('disabled settings allow saved text, no raw HTML; re-check the revision before copying, never export stale content', async t => {
  const { open,get,calls,replies }=await fixture(t);
  const text='<img src="https://example.com">\n# Notes';
  replies.push({...config,enabled:false},{...done,summary:{...done.summary,text}});
  open.click();await tick();
  assert.equal(get('summary-text').textContent,text);
  assert.equal(get('summary-settings').hidden,false);
  assert.equal(get('summary-options').hidden,true);
  assert.equal(get('summary-regenerate').hidden,true);
  const copied=[];
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>copied.push(s)},configurable:true});
  t.after(()=>{delete navigator.clipboard;});
  replies.push(empty);get('summary-copy').click();await tick();
  assert.equal(calls.length,3);assert.deepEqual(copied,[]);
  assert.equal(get('summary-text').textContent,'');
  assert.equal(get('summary-refresh').hidden,false);
});

test('secret and pending consent are cleared on sign-out; cached summary is rechecked on tab return', async t => {
  const { open, get, replies, events, calls } = await fixture(t);
  replies.push(config); get('ai-edit').click(); await tick();
  get('ai-key').value = 'unsaved';
  get('dash-logout').click();
  assert.equal(get('ai-key').value, '');
  assert.equal(get('ai-form').hidden, true);
  replies.push(config, done); open.click(); await tick();
  assert.equal(get('summary-text').textContent, done.summary.text);
  document.hidden = true; events.visibilitychange();
  assert.equal(get('summary-text').textContent, '');
  replies.push(config,empty); document.hidden = false; events.visibilitychange(); await tick();
  assert.equal(get('summary-options').hidden, false);
  get('summary-consent').checked = true;
  document.hidden = true; events.visibilitychange();
  assert.equal(get('summary-consent').checked, false);
  events.pagehide();
  assert.equal(get('summary-dialog').open, false);
  assert.ok(calls.every(([,method]) => method === 'GET'));
});

test('local sources and Drive can be combined; missing, noncontiguous or over-limit parts cannot be submitted', async t => {
  const { ui, get, replies, calls } = await fixture(t);
  const row = { id:'one', roomName:'Example', uploadedAt:1, part:1, local:true, durationMs:60000 };
  for (const extra of [ {local:false}, {part:3}, {durationMs:121*60000} ]) {
    replies.push(config,empty);
    ui.button({key:'run',parts:[row,{...row, id:'two', part:2, ...extra}]}).click();await tick();
    assert.equal(get('summary-options').hidden, true);
    assert.equal(get('summary-blocked').hidden, false);
    get('summary-consent').checked = true; get('summary-start').click();
    get('summary-close').click();
  }
  assert.equal(calls.length,6);
});

test('reported failures are localized by code, unknown detail stays private; explicit paid retry uses the new revision', async t => {
  const { open, get, replies, calls, timers } = await fixture(t);
  replies.push(config, {...running,status:'failed',error:'provider details to keep private'});
  open.click();await tick();
  assert.ok(get('summary-error').textContent);
  assert.doesNotMatch(get('summary-error').textContent,/provider details/);
  assert.match(get('summary-start').textContent,/paid/);
  assert.equal(timers.size,0);
  get('summary-consent').checked=true;replies.push(running);get('summary-start').click();await tick();
  assert.equal(calls[2][2].revision,'r2');assert.equal(timers.size,1);
});

test('close during a re-open never strands an existing job; dashboard clear also aborts the background poll', async t => {
  const { open, get, replies, timers, ui } = await fixture(t);
  replies.push(config,running);open.click();await tick();get('summary-close').click();
  assert.equal(timers.size,1);
  const late=Promise.withResolvers();replies.push(config,late.promise);
  open.click();get('summary-close').click();late.resolve(done);await tick();
  assert.equal(timers.size,1);
  assert.equal(get('summary-text').textContent,'');
  ui.clear(); assert.equal(timers.size,0);
});

test('stale settings cannot overwrite another tab; malformed or partial credentials never appear in feedback', async t => {
  const { get, replies, calls } = await fixture(t);
  replies.push({...config, apiKey:'unexpected'});get('ai-edit').click();await tick();
  assert.equal(get('ai-key').value,'');
  get('ai-key').value='sk-' + '_'.repeat(22);
  replies.push(Response.json({error:'stale'},{status:409}));
  await get('ai-form').onsubmit({preventDefault(){}});
  assert.equal(get('ai-key').value,'');assert.equal(get('ai-reload').hidden,false);
  assert.doesNotMatch(get('ai-error').textContent,/unexpected|sk-/);
  await get('ai-form').onsubmit({preventDefault(){}});assert.equal(calls.length,2);
  replies.push({...config, revision:'other', summaryModel:'gpt-5.5'});get('ai-reload').click();await tick();
  assert.equal(get('ai-model').value,'gpt-5.5');
  assert.equal(get('ai-fields').disabled,false);
});

test('Markdown download uses a safe fixed filename and UTF-8; copy sends plain text only after a fresh read', async t => {
  const { open,get,replies }=await fixture(t);
  const summary={ ...done.summary, text:'# Tiếng Việt\n<img src=x>\n- one' };
  const output={ ...done,summary };
  const downloads=[],copied=[];
  let blob;
  t.mock.method(URL,'createObjectURL',value=>{blob=value;return 'blob:fixture';});
  t.mock.method(document,'createElement',tag=>({click(){downloads.push([tag,this.download]);}}));
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>copied.push(s)},configurable:true});
  t.after(()=>{delete navigator.clipboard;});
  replies.push(config,output,output,output);open.click();await tick();
  get('summary-copy').click();await tick();assert.deepEqual(copied,[summary.text]);
  get('summary-download').click();await tick();
  assert.deepEqual(downloads,[['a',`OpenRoom-${summary.createdAt}.md`]]);
  assert.match(blob.type,/^text\/markdown;charset=utf-8$/);
  assert.equal(await blob.text(),ai.markdown(summary.text));
});

test('explicit API refusal (including HTTP 403 consent) stays distinguishable from loss of authentication', async t => {
  t.mock.method(globalThis,'fetch',async () => Response.json({error:'consent'}, {status:403}));
  await assert.rejects(ai.summaryRequest(ids[0],new AbortController().signal,'start',draft),{message:'consent'});
});

test('tab switching clears unsaved secrets but preserves non-sensitive settings and their original revision', async t => {
  const { get, replies, events } = await fixture(t);
  replies.push(config);get('ai-edit').click();await tick();
  get('ai-key').value='draft';get('ai-minutes').value='230';
  document.hidden=true;events.visibilitychange();
  assert.equal(get('ai-key').value,'');
  document.hidden=false;events.visibilitychange();
  assert.equal(get('ai-minutes').value,'230');
  assert.equal(get('ai-form').hidden,false);
});

test('safe Markdown does not opt a viewer into diagram rendering or document metadata', () => {
  const output=ai.markdown('---\ntitle: model supplied\n---\n~~~mermaid\nA --> B\n~~~\n```html\n<script>\n```');
  assert.doesNotMatch(output,/^(?:---|~~~|```)/m);
});

test('Vietnamese regeneration requires fresh consent and preserves a saved summary if the new job fails', async t => {
  const { open,get,replies,calls }=await fixture(t,'vi');
  replies.push(config,done);open.click();await tick();
  assert.match(get('summary-status').textContent,/Đã có/);
  get('summary-regenerate').click();
  assert.equal(get('summary-consent').checked,false);
  assert.match(get('summary-start').textContent,/có phí/);
  get('summary-consent').checked=true;
  get('summary-language').value='en';get('summary-language').onchange();
  assert.equal(get('summary-consent').checked,false);
  get('summary-consent').checked=true;
  replies.push({...done,revision:'r4',status:'failed',error:'quota'});
  get('summary-start').click();await tick();
  assert.deepEqual(calls.at(-1).slice(1),['PUT',{...draft,revision:'r3',language:'en'}]);
  assert.match(get('summary-error').textContent,/hạn mức/);
  assert.equal(get('summary-text').textContent,done.summary.text);
});

test('a malformed save response cannot claim a key was removed or silently change the model', async t => {
  t.mock.method(globalThis,'fetch',async ()=>Response.json(config));
  await assert.rejects(ai.saveSettings({...config, enabled:false},'',true),{message:'unconfirmed'});
  await assert.rejects(ai.saveSettings({...config, summaryModel:'gpt-5.5'},'',false),{message:'unconfirmed'});
});

test('if an explicit start stalls, time out without automatic replay and let the administrator refresh', async t => {
  const { open, get, calls, replies, timers }=await fixture(t);
  replies.push(config,empty);open.click();await tick();
  get('summary-consent').checked=true;
  const held=Promise.withResolvers();replies.push(held.promise);get('summary-start').click();
  assert.equal(timers.size,1);
  const timeout=[...timers.values()][0];timers.clear();timeout();await tick();
  assert.equal(get('summary-refresh').hidden,false);
  assert.equal(get('summary-consent').checked,false);
  held.resolve(running);await tick();
  assert.equal(calls.length,3);assert.equal(timers.size,0);
});

test('the settings link opens the editor, but cannot dismiss a pending cancellation', async t => {
  const { get, open, replies, calls }=await fixture(t);
  const disabled={...config,enabled:false};
  replies.push(disabled,empty,disabled);open.click();await tick();
  get('summary-settings').click();await tick();
  assert.equal(get('summary-dialog').open,false);
  assert.equal(get('ai-form').hidden,false);
  assert.equal(calls.length,3);
  replies.push(disabled,running);open.click();await tick();
  const held=Promise.withResolvers();replies.push(held.promise);get('summary-cancel').click();
  get('summary-settings').click();
  assert.equal(get('summary-dialog').open,true);
  held.resolve({...running,status:'cancelled'});await tick();
  assert.equal(get('summary-settings').hidden,false);
});
