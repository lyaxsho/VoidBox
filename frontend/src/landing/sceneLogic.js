/* Generated from the approved storyboard (Void2-Scene). Do not edit by hand: run node scripts/gen-landing.cjs. */
// Pure function: scroll progress (0-100) -> every layer's style and SVG attributes.
export function computeScene(p, opts) {
  const props = Object.assign({ p }, opts || {});

    const P = Math.max(0, Math.min(100, parseFloat(props.p == null ? 0 : props.p) || 0));
    const off = (v) => v === false || v === 'false';
    const showHud = !off(props.hud), showNav = !off(props.nav);
    const cl = (v) => Math.min(1, Math.max(0, v));
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const lerp = (a, b, t) => a + (b - a) * t;
    const seg = (a, b) => ease(cl((P - a) / (b - a)));
    const tr = (k) => {
      if (P <= k[0][0]) return k[0][1];
      for (let i = 1; i < k.length; i++) if (P <= k[i][0]) return lerp(k[i - 1][1], k[i][1], ease(cl((P - k[i - 1][0]) / (k[i][0] - k[i - 1][0] || 1))));
      return k[k.length - 1][1];
    };

    // Camera and folder (one object for chapters 1 to 4)
    const cx = tr([[0, 720], [35, 720], [41, 640], [52, 640], [57, 720], [100, 720]]);
    const cy = tr([[0, 528], [10, 520], [15, 505], [35, 505], [41, 470], [52, 470], [57, 500], [64, 450], [100, 450]]);
    const s = tr([[0, 1.18], [10, 1.4], [15, 1.6], [35, 1.6], [40, 0.95], [52, 0.95], [57, 1.6], [64, 2.5], [100, 2.5]]);
    const ry = tr([[0, -26], [10, -12], [15, 0], [100, 0]]);
    const rx = tr([[0, 9], [15, 0], [35, 0], [41, 54], [52, 54], [57, 0], [100, 0]]);
    const rz = tr([[35, 0], [41, -26], [52, -26], [57, 0]]);
    const zF = tr([[0, 26], [15, 12], [35, 12], [41, 120], [52, 120], [57, 12], [63, 0], [100, 0]]);
    const zS = tr([[35, 0], [41, 270], [52, 270], [57, 0]]);
    const zB = tr([[0, -26], [15, -12], [35, -12], [41, 40], [52, 40], [57, -12], [63, 0], [100, 0]]);
    const zP = -190;
    const open = tr([[0, 0], [10, 5], [16, 14], [30, 16], [35, 6], [38, 0], [100, 0]]);
    const light = tr([[0, 0.3], [15, 0.95], [35, 0.6], [40, 0.25], [57, 0.3], [64, 0.45], [67, 0], [100, 0]]);
    const backOp = tr([[0, 1], [64, 1], [67, 0], [100, 0]]);
    const frontOn = P < 64;
    const stageOn = P < 84;
    const pt = (T, x, y) => [T.cx + (x - 220) * T.s, T.cy + (y - 165) * T.s];
    const T0 = { cx, cy, s };
    const layer = (z, op, extra) => Object.assign({ position: 'absolute', left: 0, top: 0, width: 440, height: 330, transformOrigin: '220px 165px', transform: 'translate3d(' + (cx - 220).toFixed(1) + 'px,' + (cy - 165).toFixed(1) + 'px,' + z.toFixed(1) + 'px) scale(' + s.toFixed(3) + ')', opacity: op }, extra || {});

    // Dashboard window: approved layout at 1440×920, fitted
    const k = 0.848, W0 = [110, 96, 110 + 1440 * k, 96 + 920 * k];
    const sbW = (18 + 248) * k;

    // Files start outside the window: side and top are how far it reaches past this 1440 x 900 frame
    const side = props.side || 0, above = props.top || 0;
    const files = [
      { key: 'fPdf', w: 88, h: 116, slot: [150, 118, -8], from: [-200 - side, 380, -26], win: [15, 24], card: 0, name: 'COA_Pipeline.pdf', meta: '12.4 MB · 2 h ago' },
      { key: 'fCode', w: 116, h: 90, slot: [244, 104, 5], from: [-200 - side, 840, 18], win: [24, 32], card: 4, name: 'main.tsx', meta: '167 B · 1 day ago' },
      { key: 'fNote', w: 96, h: 96, slot: [192, 102, -3], from: [900, -220 - above, -12], win: [27, 35], card: 2, name: 'Exam quick notes', meta: 'Note · 6 h ago' },
      { key: 'fImg', w: 120, h: 92, slot: [214, 132, -2], from: [1660 + side, 340, 20], win: [18, 27], card: 1, name: 'voidbox_landing.png', meta: '3.1 MB · 5 h ago' },
      { key: 'fVid', w: 136, h: 80, slot: [282, 132, 6], from: [1660 + side, 820, -16], win: [21, 30], card: 3, name: 'lecture-31.mp4', meta: '482.6 MB · 12 h ago' },
    ];
    const rise = seg(57, 64) * -36;
    const recede = seg(80, 85.5);
    const cardW = (1090 - 4 * 18) / 5;
    const fileStyles = {};
    files.forEach((f) => {
      const slot = pt(T0, f.slot[0], f.slot[1] + rise / s);
      const e = seg(f.win[0], f.win[1]);
      let x = lerp(f.from[0], slot[0], e), y = lerp(f.from[1], slot[1], e) - Math.sin(Math.PI * e) * 80;
      let r = lerp(f.from[2], f.slot[2], e), z = zS;
      let sc = Math.min(s * 0.9, 1.6) * lerp(0.86, 1, e);
      let op = cl((P - f.win[0]) / 2);
      if (f.key === 'fPdf' && P > 38 && P < 57) {
        // The representative file descends through the exploded layers to the Secure tile
        const down = seg(42, 50), back = seg(51, 56.5);
        const tileX = cx - 280 + 150, tileY = cy - 20 + 197;
        const lx = lerp(slot[0], tileX, down), ly = lerp(slot[1], tileY, down);
        x = lerp(lx, slot[0], back); y = lerp(ly, slot[1], back) - Math.sin(Math.PI * down) * 40 * (1 - back);
        z = lerp(lerp(zS, zP + 8, down), zS, back);
        r = lerp(lerp(f.slot[2], 0, down), f.slot[2], back);
        sc = lerp(lerp(sc, 0.62, down), sc, back);
      }
      const kk = seg(64, 77);
      if (kk > 0) {
        const tx = W0[0] + (310 + f.card * (cardW + 18) + cardW / 2) * k, ty = W0[1] + (767 + 50) * k;
        const fit = Math.min((cardW * k * 0.78) / f.w, (100 * k * 0.8) / f.h);
        x = lerp(x, tx, kk); y = lerp(y, ty, kk); r = lerp(r, 0, kk); sc = lerp(sc, fit, kk); z = lerp(z, 60, kk);
      }
      if (P > 80) { const wx = W0[0] + (W0[2] - W0[0]) / 2, wy = W0[1] + (W0[3] - W0[1]) * 0.4, sk = 1 - 0.42 * recede; x = wx + (x - wx) * sk; y = wy + (y - wy) * sk - 60 * recede; sc *= sk; }
      op *= 1 - seg(82, 85.5);
      fileStyles[f.key] = { position: 'absolute', left: 0, top: 0, width: f.w, height: f.h, transformOrigin: (f.w / 2) + 'px ' + (f.h / 2) + 'px', transform: 'translate3d(' + (x - f.w / 2).toFixed(1) + 'px,' + (y - f.h / 2).toFixed(1) + 'px,' + z.toFixed(1) + 'px) rotate(' + r.toFixed(2) + 'deg) scale(' + sc.toFixed(3) + ')', opacity: op, filter: 'drop-shadow(0 12px 18px rgba(0,0,0,.55))' };
    });

    // Morph helpers
    const F = [[44, 120], [44, 106], [58, 106], [134, 106], [143, 106], [149, 112], [167, 130], [173, 136], [182, 136], [380, 136], [395, 136], [394, 150], [378, 330], [62, 330]];
    const rectPts = (q, sb, r) => [[q[0], q[1] + r], [q[0], q[1]], [q[0] + r, q[1]], [q[0] + sb - 6, q[1]], [q[0] + sb - 4, q[1]], [q[0] + sb - 2, q[1]], [q[0] + sb, q[1]], [q[0] + sb + 2, q[1]], [q[0] + sb + 4, q[1]], [q[2] - r, q[1]], [q[2], q[1]], [q[2], q[1] + r], [q[2], q[3]], [q[0], q[3]]];
    const fmt = (v) => v[0].toFixed(1) + ' ' + v[1].toFixed(1);
    const morph = (T, q, sb, m) => {
      const R = rectPts(q, sb, 22);
      const p = F.map((f, i) => { const a = pt(T, f[0], f[1]); return [lerp(a[0], R[i][0], m), lerp(a[1], R[i][1], m)]; });
      return { d: 'M' + fmt(p[0]) + ' Q' + fmt(p[1]) + ' ' + fmt(p[2]) + ' L' + fmt(p[3]) + ' Q' + fmt(p[4]) + ' ' + fmt(p[5]) + ' L' + fmt(p[6]) + ' Q' + fmt(p[7]) + ' ' + fmt(p[8]) + ' L' + fmt(p[9]) + ' Q' + fmt(p[10]) + ' ' + fmt(p[11]) + ' L' + fmt(p[12]) + ' L' + fmt(p[13]) + ' Z', lip: 'M' + fmt(p[8]) + ' L' + fmt(p[9]), p };
    };
    // Sidebar column grows out of the folder's tab
    const sideShape = (T, q, sb, m) => {
      const tab = [pt(T, 44, 106), pt(T, 149, 106), pt(T, 167, 136), pt(T, 44, 136)];
      const rc = [[q[0], q[1]], [q[0] + sb, q[1]], [q[0] + sb, q[3]], [q[0], q[3]]];
      const p = tab.map((a, i) => [lerp(a[0], rc[i][0], m), lerp(a[1], rc[i][1], m)]);
      return 'M' + fmt(p[0]) + ' L' + fmt(p[1]) + ' L' + fmt(p[2]) + ' L' + fmt(p[3]) + ' Z';
    };

    // Comparison folders
    const rise2 = 1 - seg(81, 86.5);
    const L0 = { cx: 470, cy: 400 + 70 * rise2, s: 0.92 }, R0 = { cx: 970, cy: 400 + 70 * rise2, s: 0.92 };
    const merge = seg(93, 98);
    const Lc = { cx: lerp(L0.cx, 720, merge), cy: lerp(L0.cy, 380, merge), s: lerp(L0.s, 1.1, merge) };
    const Rc = { cx: lerp(R0.cx, 720, merge), cy: lerp(R0.cy, 380, merge), s: lerp(R0.s, 1.1, merge) };

    let mA = '', mLip = '', mB = '', mSide = '', m = 0, morphOn = false, mBOn = false, sideOp = 0;
    if (P >= 64 && P < 80) {
      m = seg(65, 75); morphOn = true;
      const o = morph(T0, W0, sbW, m); mA = o.d; mLip = o.lip;
      mSide = sideShape(T0, W0, sbW, seg(66, 75)); sideOp = seg(66, 70);
    }
    const frameOp = seg(75, 79);
    const morphOp = P < 80 ? 1 - seg(78, 80) : 1;

    // Dashboard groups
    const dOp = (a, b) => seg(a, b);
    const g = (x, y, w, op, extra) => Object.assign({ position: 'absolute', left: x, top: y, width: w, opacity: op, transform: 'translateY(' + ((1 - op) * 14).toFixed(1) + 'px) scale(' + (0.985 + 0.015 * op).toFixed(4) + ')', transformOrigin: '50% 0' }, extra || {});
    const panel = { position: 'relative', flex: 1, height: 90, borderRadius: 20, border: '1px solid rgba(255,255,255,.09)', background: 'linear-gradient(180deg,rgba(255,255,255,.06),rgba(255,255,255,.012))', boxShadow: 'inset 0 1px 0 rgba(255,255,255,.1)', padding: '20px 22px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 2 };
    const inWin = P >= 64 && P < 86;

    // Copy
    const txt = (op, y, extra) => Object.assign({ position: 'absolute', opacity: op, transform: 'translateY(' + y.toFixed(1) + 'px)', zIndex: 12, pointerEvents: op < 0.05 ? 'none' : 'auto' }, extra);
    const t1 = tr([[0, 1], [5, 1], [11, 0]]);
    const t2 = tr([[12, 0], [17, 1], [33, 1], [37, 0]]);
    const t3 = tr([[36, 0], [40, 1], [53, 1], [57, 0]]);
    const t4 = tr([[58, 0], [63, 1], [79, 1], [81, 0]]);
    const t5 = tr([[82, 0], [86, 1], [92.5, 1], [94.5, 0]]);
    const t6 = seg(96, 99.5);
    const callOp = tr([[39, 0], [43, 1], [52, 1], [55, 0]]);
    const cmpOp = seg(85, 88) * (1 - seg(92.5, 94.5));
    const ch = P < 15 ? 0 : P < 35 ? 1 : P < 57 ? 2 : P < 81 ? 3 : 4;
    const names = ['Arrival', 'Drop', 'Storage', 'The vault', 'Your rules'];

    // Exploded-view leader points (from the projected layers to the right column)
    const proj = (x, y, z) => {
      const a = rz * Math.PI / 180, b = rx * Math.PI / 180;
      const dx = x - cx, dy = y - cy;
      const x1 = dx * Math.cos(a) - dy * Math.sin(a), y1 = dx * Math.sin(a) + dy * Math.cos(a);
      const y2 = y1 * Math.cos(b) - z * Math.sin(b), z2 = y1 * Math.sin(b) + z * Math.cos(b);
      const f = 1500 / (1500 - z2);
      return [Math.round(cx + x1 * f), Math.round(cy + y2 * f)];
    };
    const lead = (x0, y0, x1, y1) => 'M' + x0 + ' ' + y0 + ' L' + (x1 - 24) + ' ' + y0 + ' L' + x1 + ' ' + y1;
    const fp = pt(T0, 300, 220), sp = pt(T0, 250, 110), pp = [cx + 200, cy + 230];
    const d1 = proj(sp[0], sp[1], zS), d2 = proj(fp[0], fp[1], zF), d3 = proj(pp[0], pp[1], zP);
    const callBox = (top, op) => ({ position: 'absolute', left: 1080, top, width: 300, display: 'flex', flexDirection: 'column', gap: 4, opacity: op });

    return Object.assign(fileStyles, {
      floorStyle: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, background: 'radial-gradient(40% 24% at 50% 88%, rgba(255,255,255,.05), transparent 70%)', opacity: tr([[0, 1], [12, 0], [95, 0], [100, 1]]), zIndex: 0 },
      perspStyle: { position: 'absolute', left: 0, top: 0, width: 1440, height: 900, perspective: '1500px', perspectiveOrigin: cx + 'px ' + cy + 'px', zIndex: P < 64 ? 2 : 8, display: stageOn ? 'block' : 'none', pointerEvents: 'none' },
      stageStyle: { position: 'absolute', left: 0, top: 0, width: 1440, height: 900, transformStyle: 'preserve-3d', transformOrigin: cx + 'px ' + cy + 'px', transform: 'rotateX(' + rx.toFixed(2) + 'deg) rotateZ(' + rz.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg)' },
      plateStyle: { position: 'absolute', left: 0, top: 0, width: 560, height: 300, transform: 'translate3d(' + (cx - 280) + 'px,' + (cy - 20) + 'px,' + zP + 'px)', opacity: tr([[37, 0], [41, 1], [52, 1], [56, 0]]) },
      backStyle: layer(zB, backOp),
      edgeStyle: layer(zF - 5, frontOn ? 1 : 0, { transform: 'translate3d(' + (cx - 220).toFixed(1) + 'px,' + (cy - 165 + 3 * s).toFixed(1) + 'px,' + (zF - 6).toFixed(1) + 'px) scale(' + s.toFixed(3) + ')' }),
      frontStyle: layer(zF, frontOn ? 1 : 0),
      frontSvgStyle: { overflow: 'visible', display: 'block', transformOrigin: '220px 330px', transform: 'rotateX(' + (-open).toFixed(2) + 'deg)' },
      shadowOp: tr([[0, 1], [36, 1], [40, 0.3], [52, 0.3], [57, 1]]).toFixed(3),
      coreOp: light.toFixed(3),
      litOp: (light * 0.8).toFixed(3),
      lipOp: tr([[0, 0.55], [15, 0.9], [35, 0.6], [40, 0.25], [57, 0.5], [64, 0.8]]).toFixed(3),
      reflOp: tr([[0, 1], [10, 1], [16, 0]]).toFixed(3),
      calloutsStyle: { position: 'absolute', left: 0, top: 0, width: 1440, height: 900, zIndex: 9, opacity: callOp, pointerEvents: 'none' },
      lead1: lead(d1[0], d1[1], 1060, 286), lead2: lead(d2[0], d2[1], 1060, 426), lead3: lead(d3[0], d3[1], 1060, 586),
      dot1x: d1[0], dot1y: d1[1], dot2x: d2[0], dot2y: d2[1], dot3x: d3[0], dot3y: d3[1],
      call1: callBox(276, 1), call2: callBox(416, 1), call3: callBox(576, 1),
      morphStyle: { position: 'absolute', left: 0, top: 0, zIndex: 5, opacity: morphOn ? morphOp : 0, pointerEvents: 'none' },
      mA, mLip, mB, mSide,
      mFrontOp: (1 - m).toFixed(3), mDarkOp: m.toFixed(3), mSideOp: (P < 80 ? sideOp : 0).toFixed(3),
      mLipOp: (P < 80 ? 0.8 * (1 - seg(70, 76)) : 0.8 * (1 - m * 0.9)).toFixed(3), mBOp: mBOn ? 1 : 0,
      winStyle: { position: 'absolute', left: W0[0], top: W0[1], width: W0[2] - W0[0], height: W0[3] - W0[1], zIndex: 6, display: inWin ? 'block' : 'none', transformOrigin: '50% 40%', transform: 'translateY(' + (-60 * recede).toFixed(1) + 'px) scale(' + (1 - 0.42 * recede).toFixed(3) + ')', opacity: 1 - seg(82, 85.5) },
      winFrameStyle: { position: 'absolute', inset: 0, borderRadius: 22, background: '#0a0a0c', border: '1px solid rgba(255,255,255,.12)', boxShadow: '0 40px 120px -40px rgba(0,0,0,.9)', opacity: frameOp },
      dashStyle: { position: 'absolute', left: 0, top: 0, width: 1440, height: 920, transform: 'scale(' + k + ')', transformOrigin: '0 0' },
      dSide: g(18, 18, 248, dOp(67, 73), { height: 884, display: 'flex', flexDirection: 'column', gap: 2, boxSizing: 'border-box', padding: '20px 14px', borderRadius: 28, border: '1px solid rgba(255,255,255,.08)', background: 'linear-gradient(180deg,rgba(255,255,255,.05),rgba(255,255,255,.01))' }),
      dHead: g(310, 40, 1090, dOp(69, 75), { display: 'flex', alignItems: 'flex-start', gap: 14 }),
      dStats: g(310, 187, 1090, dOp(70, 76), { display: 'flex', gap: 18 }),
      dCharts: g(310, 299, 1090, dOp(71, 77), { display: 'flex', gap: 18 }),
      dPinned: g(310, 551, 1090, dOp(72, 78)),
      dRecent: g(310, 723, 1090, dOp(73, 78)),
      glass: panel,
      glassBig: Object.assign({}, panel, { height: 228, justifyContent: 'flex-start', padding: '24px 26px' }),
      pin: Object.assign({}, panel, { height: 88 }),
      recent: [0, 1, 2, 3, 4].map((i) => { const f = files.find((x) => x.card === i); return { name: f.name, meta: f.meta }; }),
      cmp: [
        { style: { position: 'absolute', left: 0, top: 0, width: 440, height: 330, transformOrigin: '220px 165px', transform: 'translate(' + (Lc.cx - 220).toFixed(1) + 'px,' + (Lc.cy - 165).toFixed(1) + 'px) scale(' + Lc.s.toFixed(3) + ')', zIndex: 7, display: P >= 80 ? 'block' : 'none', opacity: seg(81.5, 85.5) }, back: '1', front: '1', glow: lerp(0.35, 0.55, merge).toFixed(3), lip: lerp(0.4, 0.75, merge).toFixed(3), refl: seg(96, 100).toFixed(3) },
        { style: { position: 'absolute', left: 0, top: 0, width: 440, height: 330, transformOrigin: '220px 165px', transform: 'translate(' + (Rc.cx - 220).toFixed(1) + 'px,' + (Rc.cy - 165).toFixed(1) + 'px) scale(' + Rc.s.toFixed(3) + ')', zIndex: 7, opacity: seg(82.5, 86.5) * (1 - seg(95, 97.5)), display: P >= 80 ? 'block' : 'none' }, back: '1', front: '1', glow: '0.6', lip: '0.9', refl: '0' },
      ],
      faceLogoStyle: { position: 'absolute', left: Lc.cx - 75, top: Lc.cy + (235 - 165) * Lc.s - 55, width: 150, height: 111, zIndex: 8, opacity: (0.85 * seg(96.5, 100)).toFixed(3), mixBlendMode: 'screen' },
      cmpInfoStyle: { position: 'absolute', left: 0, top: 616, width: 1440, height: 200, zIndex: 9, opacity: cmpOp, transform: 'translateY(' + (16 * (1 - cmpOp)).toFixed(1) + 'px)' },
      t1Style: txt(t1, -90 * seg(3, 11), { left: 0, right: 0, top: 118, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }),
      ctaStyle: txt(t1, 30 * seg(3, 11), { left: 0, right: 0, top: 770, display: 'flex', justifyContent: 'center', gap: 12 }),
      factsStyle: txt(t1, 30 * seg(3, 11), { left: 0, right: 0, top: 838, display: 'flex', justifyContent: 'center', gap: 26, whiteSpace: 'nowrap', fontSize: 16, color: 'rgba(255,255,255,.86)' }),
      t2Style: txt(t2, P < 17 ? 24 * (1 - t2) : -28 * seg(33, 37), { left: 96, top: 140, width: 520, display: 'flex', flexDirection: 'column', gap: 18 }),
      t3Style: txt(t3, P < 40 ? 24 * (1 - t3) : -28 * seg(53, 57), { left: 96, top: 132, width: 560 }),
      t4Style: txt(t4, 0, { left: 0, right: 0, top: 26, display: 'flex', justifyContent: 'center', zIndex: 21, pointerEvents: 'none' }),
      t5Style: txt(t5, 16 * (1 - t5), { left: 0, right: 0, top: 110, display: 'flex', justifyContent: 'center' }),
      t6Style: txt(t6, 18 * (1 - t6), { left: 0, right: 0, top: 606, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center' }),
      navStyle: { position: 'absolute', left: 0, right: 0, top: 0, height: 84, display: showNav ? 'flex' : 'none', alignItems: 'center', padding: '0 40px', gap: 26, zIndex: 20 },
      navLogoStyle: { opacity: 1 - seg(63, 66) * (1 - seg(93, 96)) },
      // The buttons sit under the headline at the start and under the last line at the end; in between they are up here.
      navPairStyle: { display: 'flex', gap: 12, opacity: seg(8, 12) * (1 - seg(94, 97)) },
      skipStyle: { fontSize: 16, color: 'rgba(255,255,255,.86)', textDecoration: 'none', opacity: P > 94 || !showHud ? 0 : 1 },
      hudStyle: { position: 'absolute', left: 40, bottom: 30, display: showHud ? 'flex' : 'none', alignItems: 'center', gap: 14, whiteSpace: 'nowrap', zIndex: 20, opacity: P > 95 ? 0 : 1 - seg(62, 64) * (1 - seg(81, 83)) },
      hudFill: { position: 'absolute', left: 0, top: 0, bottom: 0, width: P + '%', background: '#fff' },
      chapterLabel: '0' + (ch + 1) + ' / 05  ·  ' + names[ch],
      cueStyle: { position: 'absolute', right: 40, bottom: 26, display: 'flex', alignItems: 'center', gap: 9, whiteSpace: 'nowrap', fontSize: 16, fontWeight: 500, color: 'rgba(255,255,255,.9)', zIndex: 20, opacity: showHud ? 1 - seg(0.5, 4) : 0 },
    });
  
}
