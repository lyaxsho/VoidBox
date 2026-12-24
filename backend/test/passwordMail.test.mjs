import test from 'node:test';
import assert from 'node:assert/strict';

process.env.RESEND_API_KEY = 'test';
const { sendPasswordResetEmail, sendEmailCode } = await import('../dist/email.js');
const sent = [];
globalThis.fetch = async (_url, o) => { sent.push(JSON.parse(o.body)); return new Response('{"id":"1"}', { status: 200, headers: { 'content-type': 'application/json' } }); };

test('the password mail says what a new password ends', async () => {
  await sendPasswordResetEmail('a@example.com', 'tok');
  assert.match(sent.at(-1).html, /15&nbsp;minutes\. A new password signs you out everywhere and ends your access tokens, so the CLI and your scripts will need new ones\./);
});
test('the mail with a code is one text for everybody', async () => {
  await sendEmailCode("o'neil&co@example.com", '012345');
  const { subject, html } = sent.at(-1);
  assert.equal(subject, '012345 is your VoidBox code');
  assert.ok(html.includes('012345') && html.includes('o&#39;neil&amp;co@example.com'));
  assert.doesNotMatch(html, /href=""|24&nbsp;hours|activate|create a VoidBox account/);
});
