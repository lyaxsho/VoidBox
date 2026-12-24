// Signing out asks the open page first whether something would be lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guardSignOut, unsavedNote, type UnsavedNote } from '../src/lib/signOutGuard.ts';

const note: UnsavedNote = { title: 'Rent', text: 'Rent\n\n5 months', folder: 'Papers', locked: true, save: async () => '' };
test('nothing open, nothing to ask', async () => { assert.equal(await unsavedNote(), null); });
test('the page that is open answers, and stops when it closes', async () => {
  const stop = guardSignOut(async () => note);
  assert.equal(await unsavedNote(), note);
  const stopNext = guardSignOut(async () => null); // another note page took over before this one was gone
  stop();
  assert.equal(await unsavedNote(), null);
  stopNext();
  assert.equal(await unsavedNote(), null);
});
test('a check that fails does not keep anybody signed in', async () => {
  const stop = guardSignOut(async () => { throw new Error('broken'); });
  assert.equal(await unsavedNote(), null);
  stop();
});
