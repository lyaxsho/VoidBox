// Regenerates frontend/src/landing/{sceneMarkup.ts,sceneLogic.js} from the approved storyboard in docs/landing-storyboard.
// Usage: node scripts/gen-landing.cjs
// Builds the landing's markup + scene logic from the approved storyboard (Void2-*.dc.html).
const fs = require('fs');
const path = require('path');
const P = path.join(__dirname, '../docs/landing-storyboard') + '/', OUT = path.join(__dirname, '../frontend/src/landing');
const read = (f) => fs.readFileSync(P + f, 'utf8');
const body = (src) => src.split('<x-dc>')[1].split('</x-dc>')[0].replace(/<helmet>[\s\S]*?<\/helmet>/, '').trim();
const script = (src) => src.split('data-dc-script')[1].split('>').slice(1).join('>').split('</script>')[0];
const logoPath = read('Void2-Logo.dc.html').match(/ d="([^"]+)"/)[1];
const logo = (w, color) => `<svg viewBox="8 30 370 275" width="${w}" height="${Math.round(w * 275 / 370)}" role="img" aria-label="VoidBox" style="display: block;"><path fill="${color || '#f4f4f5'}" fill-rule="evenodd" d="${logoPath}"></path></svg>`;
const inlineLogo = (h) => h.replace(/<dc-import name="Void2-Logo" width="(\d+)"(?: color="([^"]+)")?[^>]*><\/dc-import>/g, (_, w, c) => logo(+w, c));
const folderArt = read('Void-FolderArt.dc.html');
const faSvg = body(folderArt);
const inlineFolder = (h) => h.replace(/<dc-import name="Void-FolderArt" width="(\d+)"( sheets="\{\{ on \}\}")?[^>]*><\/dc-import>/g, (_, w, sh) => {
  let s = faSvg.replace('{{ w }}', w).replace('{{ h }}', Math.round(w * 0.75)).replace('{{ glow }}', sh ? '0.9' : '0.4');
  s = sh ? s.replace(/<sc-if[^>]*>([\s\S]*?)<\/sc-if>/, '$1') : s.replace(/<sc-if[\s\S]*?<\/sc-if>/, '');
  return s.replace(/id="fa/g, 'id="fa' + w).replace(/url\(#fa/g, 'url(#fa' + w);
});
const actions = (h) => h
  .replace(/<a href="#" style="([^"]*)">Get started<\/a>/g, '<button type="button" data-act="start" style="$1; border: 0; cursor: pointer; font-family: inherit;">Get started</button>')
  .replace(/<a href="#" style="([^"]*)">Sign in<\/a>/g, '<button type="button" data-act="signin" style="$1; background: none; cursor: pointer; font-family: inherit;">Sign in</button>')
  .replace(/<a href="#" style="\{\{ skipStyle \}\}">Skip intro<\/a>/g, '<button type="button" data-act="skip" style="{{ skipStyle }}">Skip intro</button>')
  .replace(/<a href="#" style="([^"]*)">About &amp; privacy<\/a>/g, '<a href="/policies" style="$1">About &amp; privacy</a>');

// ---- Scene
let scene = actions(inlineLogo(body(read('Void2-Scene.dc.html'))));
// expand the two static loops
const recent = [['COA_Pipeline.pdf', '12.4 MB · 2 h ago'], ['voidbox_landing.png', '3.1 MB · 5 h ago'], ['Exam quick notes', 'Note · 6 h ago'], ['lecture-31.mp4', '482.6 MB · 12 h ago'], ['main.tsx', '167 B · 1 day ago']];
scene = scene.replace(/<sc-for list="\{\{ recent \}\}"[^>]*>([\s\S]*?)<\/sc-for>/, (_, t) => recent.map(([n, m]) => t.replace('{{ rc.name }}', n).replace('{{ rc.meta }}', m)).join(''));
scene = scene.replace(/<sc-for list="\{\{ cmp \}\}"[^>]*>([\s\S]*?)<\/sc-for>/, (_, t) => [0, 1].map((i) => t.replace(/\{\{ cf\.(\w+) \}\}/g, (__, k) => '{{ cmp' + i + '_' + k + ' }}').replace(/id="v2c/g, 'id="v2c' + i).replace(/url\(#v2c/g, 'url(#v2c' + i)).join(''));
// holes -> data bindings
scene = scene.replace(/ ([\w-]+)="\{\{ ([\w$]+) \}\}"/g, (_, attr, key) => ` data-b-${attr}="${key}"`);
scene = scene.replace(/\{\{ ([\w$]+) \}\}/g, (_, key) => `<span data-t="${key}"></span>`);
if (/\{\{/.test(scene)) throw new Error('unbound hole left');

// ---- Logic: the storyboard's renderVals, as a pure function of progress
let js = script(read('Void2-Scene.dc.html'));
js = js.replace(/^[\s\S]*?renderVals\(\) \{/, '').replace(/\}\s*\}\s*$/, '');
js = js.replace(/this\.props/g, 'props');
js = js.replace(/cmp: \[/, 'cmp: [');
const logic = `/* Generated from the approved storyboard (Void2-Scene). Do not edit by hand: run node scripts/gen-landing.cjs. */
// Pure function: scroll progress (0-100) -> every layer's style and SVG attributes.
export function computeScene(p, opts) {
  const props = Object.assign({ p }, opts || {});
${js}
}
`;

// ---- Mobile
let mobile = actions(inlineFolder(inlineLogo(body(read('Void2-Mobile.dc.html')))));
if (/\{\{|dc-import/.test(mobile)) throw new Error('mobile hole left');

const esc = (s) => '`' + s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`';
fs.writeFileSync(OUT + '/sceneMarkup.ts', `/* Generated from the approved storyboard (Void2-Scene, Void2-Mobile). Do not edit by hand: run node scripts/gen-landing.cjs. */\nexport const SCENE_HTML = ${esc(scene)};\nexport const MOBILE_HTML = ${esc(mobile)};\n`);
fs.writeFileSync(OUT + '/sceneLogic.js', logic);
fs.writeFileSync(OUT + '/sceneLogic.d.ts', `export function computeScene(p: number, opts?: { hud?: boolean; nav?: boolean; side?: number; top?: number }): Record<string, unknown>;\n`);
console.log('scene', scene.length, 'mobile', mobile.length, 'logic', logic.length);
