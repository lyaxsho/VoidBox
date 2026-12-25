import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeScene } from '../src/landing/sceneLogic.js';
import { MOBILE_HTML, SCENE_HTML } from '../src/landing/sceneMarkup.ts';

type Style = { opacity: number | string; transform: string; width: number };
const at = (p: number, opts?: { side?: number; top?: number }) => computeScene(p, opts) as Record<string, Style>;

test('one pair of buttons shows at a time: under the headline, in the top bar, then under the last line', () => {
  for (let p = 0; p <= 100; p += 0.5) {
    const s = at(p);
    const shown = [s.ctaStyle, s.navPairStyle, s.t6Style].filter((x) => Number(x.opacity) > 0.5).length;
    assert.ok(shown <= 1, `${shown} pairs at ${p}`);
  }
  assert.equal(Number(at(0).ctaStyle.opacity), 1);
  assert.equal(Number(at(50).navPairStyle.opacity), 1);
  assert.equal(Number(at(100).t6Style.opacity), 1);
});

test('files start outside the window, however wide or tall it is', () => {
  const x = (s: Style) => Number(/translate3d\((-?[\d.]+)px/.exec(s.transform)![1]);
  const y = (s: Style) => Number(/px,(-?[\d.]+)px,/.exec(s.transform)![1]);
  for (const [side, top] of [[0, 0], [900, 0], [0, 600]]) {
    const s = at(12, { side, top });
    for (const k of ['fPdf', 'fCode']) assert.ok(x(s[k]) + s[k].width < -side, `${k} shows at the left edge`);
    for (const k of ['fImg', 'fVid']) assert.ok(x(s[k]) > 1440 + side, `${k} shows at the right edge`);
    assert.ok(y(s.fNote) + 96 < -top, 'the note shows at the top edge');
  }
});

test('the first screen says it is free, needs an account, and the size limit', () => {
  for (const html of [SCENE_HTML, MOBILE_HTML]) for (const fact of ['Free<', 'Needs an account<', 'Up to 8 GB per file<']) assert.ok(html.includes(fact), fact);
});
