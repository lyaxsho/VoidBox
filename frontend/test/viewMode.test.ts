// The View menu's choice: each page has its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/browser.mjs';

test('List in My Drops does not follow into Media, and an old choice stays with My Drops', async () => {
  localStorage.setItem('vb-view-mode', 'list');
  const { v } = await load({ v: 'lib/viewMode' });
  const now = () => [localStorage.getItem('vb-view-mode'), localStorage.getItem('vb-view-media')];
  assert.deepEqual([v.viewModeOf('drops'), v.viewModeOf('media')], ['list', 'lg']);
  v.setViewMode('media', 'details'); assert.deepEqual(now(), ['list', 'details']);
  v.setViewMode('drops', 'sm'); assert.deepEqual([v.viewModeOf('drops'), v.viewModeOf('media')], ['sm', 'details']);
});
test('an unknown choice falls back to large icons', async () => {
  localStorage.setItem('vb-view-mode', 'huge');
  const { v } = await load({ v: 'lib/viewMode' });
  assert.equal(v.viewModeOf('drops'), 'lg');
});
