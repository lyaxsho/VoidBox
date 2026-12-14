// Renders the README artwork in docs/readme/ with Vercel Satori.
// Run: cd scripts/readme-art && npm install && npm run build
import satori from 'satori';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../docs/readme');
const font = (pkg, file) => readFile(path.join(here, 'node_modules/@fontsource', pkg, 'files', file));

const fonts = [
  { name: 'Bricolage', weight: 600, data: await font('bricolage-grotesque', 'bricolage-grotesque-latin-600-normal.woff') },
  { name: 'Bricolage', weight: 800, data: await font('bricolage-grotesque', 'bricolage-grotesque-latin-800-normal.woff') },
  { name: 'Plex', weight: 400, data: await font('ibm-plex-sans', 'ibm-plex-sans-latin-400-normal.woff') },
  { name: 'Plex', weight: 600, data: await font('ibm-plex-sans', 'ibm-plex-sans-latin-600-normal.woff') },
  { name: 'Deva', weight: 700, data: await font('noto-sans-devanagari', 'noto-sans-devanagari-devanagari-700-normal.woff') },
];

// The VoidBox logo (white on transparent), trimmed from frontend/public/darkpro.png.
const logo = `data:image/png;base64,${(await readFile(path.resolve(here, '../../docs/readme/logo.png'))).toString('base64')}`;

// Palette: an ink-violet void, Telegram's own blue as the event horizon.
const C = {
  void: '#120F24',
  deep: '#0A0818',
  horizon: '#2AABEE',
  aurora: '#9D8CFF',
  paper: '#EDEBF7',
  dust: '#8A85A8',
  rim: '#2B2650',
};

// Tiny hyperscript so we can skip a JSX build step.
const h = (type, style = {}, ...children) => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.flat().filter((c) => c !== null && c !== false) },
});
const text = (style, value) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: value } });

async function render(name, width, height, tree) {
  const svg = await satori(tree, { width, height, fonts });
  await writeFile(path.join(out, name), svg);
  console.log(`wrote docs/readme/${name}`);
}

// A file card drifting toward the void.
const shard = ({ x, y, w, rot, label, alpha }) =>
  h(
    'div',
    {
      position: 'absolute',
      left: x,
      top: y,
      width: w,
      height: w * 1.25,
      transform: `rotate(${rot}deg)`,
      opacity: alpha,
      borderRadius: 6,
      border: `1.5px solid ${C.aurora}`,
      backgroundColor: 'rgba(157,140,255,0.08)',
      alignItems: 'flex-end',
      justifyContent: 'center',
      paddingBottom: w * 0.12,
    },
    text({ fontFamily: 'Plex', fontWeight: 600, fontSize: w * 0.2, color: C.paper }, label),
  );

const ring = (size, color, alpha, widthPx = 1.5) =>
  h('div', {
    position: 'absolute',
    width: size,
    height: size,
    left: (520 - size) / 2,
    top: (520 - size) / 2,
    borderRadius: size,
    border: `${widthPx}px solid ${color}`,
    opacity: alpha,
  });

// ── 1. Hero banner ─────────────────────────────────────────────────────────
const hero = h(
  'div',
  { width: 1280, height: 460, backgroundColor: C.void, position: 'relative', overflow: 'hidden' },
  // The void: concentric horizon rings with a dark core.
  h(
    'div',
    { position: 'absolute', right: -60, top: -30, width: 520, height: 520 },
    h('div', {
      position: 'absolute',
      left: 0,
      top: 0,
      width: 520,
      height: 520,
      borderRadius: 520,
      backgroundImage: `radial-gradient(circle at 50% 50%, ${C.deep} 0%, ${C.deep} 30%, rgba(42,171,238,0.28) 34%, rgba(157,140,255,0.10) 52%, rgba(18,15,36,0) 70%)`,
    }),
    ring(500, C.rim, 0.9),
    ring(410, C.aurora, 0.25),
    ring(320, C.aurora, 0.45),
    ring(232, C.horizon, 0.9, 2.5),
    h(
      'div',
      {
        position: 'absolute',
        left: 150,
        top: 150,
        width: 220,
        height: 220,
        borderRadius: 220,
        backgroundColor: C.deep,
        alignItems: 'center',
        justifyContent: 'center',
      },
      text({ fontFamily: 'Deva', fontWeight: 700, fontSize: 96, color: C.horizon, marginTop: 6 }, 'ख'),
    ),
    shard({ x: 22, y: 120, w: 58, rot: -18, label: 'mp4', alpha: 0.95 }),
    shard({ x: 92, y: 300, w: 44, rot: 14, label: 'pdf', alpha: 0.7 }),
    shard({ x: 120, y: 40, w: 34, rot: 28, label: 'zip', alpha: 0.5 }),
    shard({ x: 410, y: 380, w: 30, rot: -32, label: 'md', alpha: 0.45 }),
  ),
  // Wordmark + promise.
  h(
    'div',
    { flexDirection: 'column', position: 'absolute', left: 80, top: 54, width: 700 },
    { type: 'img', props: { src: logo, width: 291, height: 210, style: { width: 291, height: 210 } } },
    text(
      { fontFamily: 'Plex', fontWeight: 400, fontSize: 30, color: C.paper, marginTop: 26, lineHeight: 1.35, width: 600 },
      'Drop a file, get a link. The bytes live in Telegram channels.',
    ),
    h(
      'div',
      { marginTop: 34, alignItems: 'center' },
      h('div', { width: 10, height: 10, borderRadius: 10, backgroundColor: C.horizon, marginRight: 12 }),
      text({ fontFamily: 'Plex', fontWeight: 400, fontSize: 20, color: C.dust }, 'Files, notes and sharing, up to 8 GB per upload'),
    ),
  ),
);

// ── 2. Upload flow (a real sequence, so numbers carry meaning) ───────────
const steps = [
  ['Drop', 'Drag, paste or pick. 8 MB chunks resume after a dropped connection.'],
  ['Relay', 'The server holds a temp copy and sends it over MTProto in a worker thread.'],
  ['Land in Telegram', 'Shared bot channel, or your own VoidBox Drive channel. Temp copy deleted.'],
  ['Share & expire', 'Restricted, anyone with the link, or people by email. Expired drops are swept.'],
];
const flow = h(
  'div',
  { width: 1280, height: 300, backgroundColor: C.void, padding: '48px 64px', flexDirection: 'column', position: 'relative' },
  h('div', { position: 'absolute', left: 94, width: 890, top: 77, height: 2, backgroundImage: `linear-gradient(90deg, ${C.aurora}, ${C.horizon})`, opacity: 0.6 }),
  h(
    'div',
    { justifyContent: 'space-between' },
    steps.map(([title, body], i) =>
      h(
        'div',
        { flexDirection: 'column', width: 262 },
        h(
          'div',
          {
            width: 60,
            height: 60,
            borderRadius: 60,
            backgroundColor: i === 2 ? C.horizon : C.void,
            border: `2px solid ${i === 2 ? C.horizon : C.aurora}`,
            alignItems: 'center',
            justifyContent: 'center',
          },
          text({ fontFamily: 'Bricolage', fontWeight: 800, fontSize: 26, color: i === 2 ? C.deep : C.paper }, String(i + 1)),
        ),
        text({ fontFamily: 'Bricolage', fontWeight: 600, fontSize: 30, color: C.paper, marginTop: 24, letterSpacing: -0.5 }, title),
        text({ fontFamily: 'Plex', fontWeight: 400, fontSize: 19, color: C.dust, marginTop: 10, lineHeight: 1.45 }, body),
      ),
    ),
  ),
);

// ── 3. Storage modes ──────────────────────────────────────────────────────
const mode = (title, who, facts, accent, filled) =>
  h(
    'div',
    {
      flexDirection: 'column',
      width: 560,
      padding: '40px 44px',
      height: 350,
      borderRadius: 18,
      border: `1.5px solid ${filled ? accent : C.rim}`,
      backgroundColor: filled ? 'rgba(42,171,238,0.07)' : C.void,
    },
    h(
      'div',
      { alignItems: 'center', justifyContent: 'space-between' },
      text({ fontFamily: 'Bricolage', fontWeight: 800, fontSize: 44, color: C.paper, letterSpacing: -1.5 }, title),
      text({ fontFamily: 'Plex', fontWeight: 600, fontSize: 18, color: accent }, who),
    ),
    h(
      'div',
      { flexDirection: 'column', marginTop: 26 },
      facts.map(([big, small]) =>
        h(
          'div',
          { marginTop: 16, alignItems: 'flex-start' },
          text({ fontFamily: 'Bricolage', fontWeight: 600, fontSize: 24, color: C.paper, width: 130, lineHeight: 1.15 }, big),
          text({ fontFamily: 'Plex', fontWeight: 400, fontSize: 19, color: C.dust, width: 340, lineHeight: 1.4, marginTop: 1 }, small),
        ),
      ),
    ),
  );
const modes = h(
  'div',
  { width: 1280, height: 430, backgroundColor: C.deep, padding: '40px 64px', justifyContent: 'space-between', alignItems: 'center' },
  mode(
    'Standard',
    'default',
    [
      ['8 GB', 'per upload, sent by the VoidBox bot in parts up to 2000 MiB'],
      ['Shared', 'one VoidBox channel, no Telegram account needed'],
      ['Per drop', 'Restricted, anyone with the link, or people by email'],
    ],
    C.aurora,
    false,
  ),
  mode(
    'Secure',
    'your Telegram',
    [
      ['8 GB', 'per upload, over parallel MTProto senders'],
      ['Your channel', 'kept in your own VoidBox Drive channel'],
      ['Linked', 'by OTP code (and 2FA); the session is kept server-side'],
    ],
    C.horizon,
    true,
  ),
);

await mkdir(out, { recursive: true });
await render('hero.svg', 1280, 460, hero);
await render('upload-flow.svg', 1280, 300, flow);
await render('storage-modes.svg', 1280, 430, modes);
