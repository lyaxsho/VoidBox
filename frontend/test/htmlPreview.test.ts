// The preview of an HTML file somebody else wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlPreview } from '../src/lib/htmlPreview.ts';

test('an HTML file is shown without loading anything from elsewhere', () => {
  const page = htmlPreview('<h1>x</h1>');
  assert.match(page, /^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(page, /https?:/); assert.ok(page.endsWith('<h1>x</h1>'));
});
