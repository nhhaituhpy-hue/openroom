import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
test('host password form is opt-in with current-password and persistent hints', () => {
  assert.ok(html.includes('id="member-password-fields" class="hidden"'));
  assert.ok(html.includes('autocomplete="current-password"'));
  for (const field of ['host-email','member-password']) {
    assert.ok(html.includes(`aria-describedby="${field}-hint ${field}-error"`));
    assert.ok(html.includes(`id="${field}-hint"`));
  }
});

test('host password submit rejects incomplete values, keeps OTP optional and only accepts a successful response',async () => {
  const { memberSignIn } = await import('../src/member-signin.ts');
  const secret = randomBytes(22).toString('hex');
  let calls = 0;
  const post = async (path, init) => {
    calls++;
    assert.equal(path, '/api/auth/password');
    assert.equal(init.method, 'POST');
    assert.equal(init.body.email, 'an@example.com');
    assert.ok(init.body.password === secret);
    return calls === 1 ? {} : {ok:true};
  };
  assert.equal(await memberSignIn('an',secret,post),'invalid.email');
  assert.equal(await memberSignIn('an@example.com','',post),'owner.invalid');
  assert.equal(calls,0);
  assert.equal(await memberSignIn(' AN@example.com ',secret,post),'owner.invalid');
  assert.equal(await memberSignIn('an@example.com',secret,post),null);
  assert.equal(await memberSignIn('an@example.com',secret,async()=>({error:'rate-limited'})),'err.rate-limited');
  assert.equal(await memberSignIn('an@example.com',secret,async()=>{throw new Error()}),'err.unreachable');
});
