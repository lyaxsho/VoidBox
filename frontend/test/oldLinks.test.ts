import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { load } from './helpers/browser.mjs';

const pages = await load({ magic: 'components/MagicLinkPage', verify: 'components/VerifyEmailPage' });

test('an old emailed link says that it expired and signs nobody in', () => {
  for (const page of [pages.magic.default, pages.verify.default]) {
    const html = renderToString(createElement(MemoryRouter, { initialEntries: ['/x?token=abc'] }, createElement(page)));
    assert.match(html, /This link has expired/);
    assert.doesNotMatch(page.toString(), /fetch|localStorage/);
  }
});
