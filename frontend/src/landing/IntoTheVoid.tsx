import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SCENE_HTML, MOBILE_HTML } from './sceneMarkup';
import { bindScene } from './bindScene';
import './landing.css';

const MetallicPaint = lazy(() => import('../components/approved/MetallicPaint/MetallicPaint'));

type Mode = 'cinematic' | 'stacked' | 'phone';
const SCENE_W = 1440, SCENE_H = 900;
/** Scroll length of the pinned film, in viewport heights. */
const FILM_VH = 5.25;
/** Chapter labels on the master timeline (timeline time = scroll progress 0-100). */
const CHAPTERS = { arrival: 0, drop: 15, storage: 35, vault: 57, rules: 81, finish: 100 } as const;
/** Static compositions used when the film does not run: chapter end states. */
const STACK = [0, 33, 48, 80, 89, 100];
/** Held compositions the film gently settles on when the visitor stops scrolling. */
const REST = [0, 31, 47, 79, 90, 100];

function pickMode(): Mode {
  if (typeof window === 'undefined') return 'stacked';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const w = window.innerWidth, h = window.innerHeight;
  if (w < 1024) return 'phone';
  if (reduce || h < 620) return 'stacked';
  return 'cinematic';
}

function useMode() {
  const [mode, setMode] = useState<Mode>(pickMode);
  useEffect(() => {
    let t = 0;
    const update = () => { window.clearTimeout(t); t = window.setTimeout(() => setMode(pickMode()), 150); };
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener('resize', update);
    mq.addEventListener('change', update);
    return () => { window.clearTimeout(t); window.removeEventListener('resize', update); mq.removeEventListener('change', update); };
  }, []);
  return mode;
}

interface Props {
  /** Signed out: opens the existing sign-in / sign-up flow. Signed in: opens the vault. */
  onStart: () => void;
  onSignIn: () => void;
  signedIn?: boolean;
}

/** Signed-out landing page: "Into the Void" (approved storyboard V2). */
export default function IntoTheVoid({ onStart, onSignIn, signedIn = false }: Props) {
  const mode = useMode();
  const rootRef = useRef<HTMLDivElement>(null);
  // Signed in: every Get started becomes "Open your vault" and Sign in disappears.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>('[data-act="start"]').forEach((b) => { b.textContent = signedIn ? 'Open your vault' : 'Get started'; });
    root.querySelectorAll<HTMLElement>('[data-act="signin"]').forEach((b) => { b.style.display = signedIn ? 'none' : ''; });
  }, [signedIn, mode]);
  const onAction = useCallback((e: React.MouseEvent) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'start') onStart();
    if (btn.dataset.act === 'signin') onSignIn();
  }, [onStart, onSignIn]);

  return (
    <div ref={rootRef} className="vb-landing" onClick={onAction}>
      {mode === 'cinematic' && <Film />}
      {mode === 'stacked' && <Stacked />}
      {mode === 'phone' && <Phone />}
      <LandingFooter onSignIn={onSignIn} signedIn={signedIn} />
    </div>
  );
}

/** The pinned, scroll-scrubbed film. GSAP loads only here. */
function Film() {
  const pinRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const metalRef = useRef<HTMLDivElement>(null);
  const [metal, setMetal] = useState(false);
  const metalOn = useRef(false);

  // Fit the 1440×900 composition into any desktop viewport without distortion.
  useLayoutEffect(() => {
    const fit = () => {
      const s = Math.min(window.innerWidth / SCENE_W, window.innerHeight / SCENE_H);
      if (boxRef.current) boxRef.current.style.transform = `translate(-50%, -50%) scale(${s})`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    const pin = pinRef.current, scene = sceneRef.current;
    if (!pin || !scene) return;
    const apply = bindScene(scene);
    const draw = (p: number) => {
      const vals = apply(p);
      const face = vals.faceLogoStyle as Record<string, number | string> | undefined;
      if (face && metalRef.current) {
        const st = metalRef.current.style;
        st.left = `${face.left}px`; st.top = `${face.top}px`; st.opacity = String(face.opacity);
      }
      if (p > 88 && !metalOn.current) { metalOn.current = true; setMetal(true); }
    };
    draw(0);

    let dead = false;
    let cleanup = () => {};
    (async () => {
      const [{ gsap }, { ScrollTrigger }] = await Promise.all([import('gsap'), import('gsap/ScrollTrigger')]);
      if (dead) return;
      gsap.registerPlugin(ScrollTrigger);
      const ctx = gsap.context(() => {
        const state = { p: 0 };
        // One master timeline owns the whole film; its time is scroll progress (0-100).
        const tl = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: {
            trigger: pin,
            start: 'top top',
            end: () => `+=${window.innerHeight * FILM_VH}`,
            pin: true,
            // Smoothed scrubbing: progress eases toward the scroll position instead of
            // copying uneven wheel steps, then settles on the nearest held composition.
            scrub: 1.6,
            snap: { snapTo: REST.map((p) => p / 100), duration: { min: 0.4, max: 1.1 }, delay: 0.35, ease: 'power2.inOut', inertia: false },
            invalidateOnRefresh: true,
            anticipatePin: 1,
          },
        });
        tl.to(state, { p: 100, duration: 100, onUpdate: () => draw(state.p) }, 0);
        Object.entries(CHAPTERS).forEach(([name, at]) => tl.addLabel(name, at));

        // Skip intro: jump to the finished composition and put focus on its Get started button.
        scene.querySelector<HTMLElement>('[data-act="skip"]')?.addEventListener('click', () => {
          const st = tl.scrollTrigger!;
          window.scrollTo({ top: st.end, behavior: 'instant' as ScrollBehavior });
          requestAnimationFrame(() => {
            draw(100);
            scene.querySelector<HTMLElement>('[data-b-style="t6Style"] [data-act="start"]')?.focus({ preventScroll: true });
          });
        });
      }, pin);
      document.fonts?.ready.then(() => { if (!dead) ScrollTrigger.refresh(); });
      cleanup = () => ctx.revert();
    })();
    return () => { dead = true; cleanup(); };
  }, []);

  return (
    <section ref={pinRef} className="vb-film" aria-label="VoidBox, in five scenes">
      <div ref={boxRef} className="vb-film-box">
        <div ref={sceneRef} dangerouslySetInnerHTML={{ __html: SCENE_HTML }} />
        <div ref={metalRef} className="vb-film-metal" aria-hidden="true">
          {metal && (
            <Suspense fallback={null}>
              <MetallicPaint imageSrc="/voidbox-wordmark-dark.png" speed={0.25} distortion={0.04} dispersion={0} dpr={1} />
            </Suspense>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Phones and tablets: the approved single-column markup. The desktop film does not fit a phone,
 * so each chapter plays its own short entrance as it scrolls into view (CSS in landing.css;
 * nothing moves under reduced motion), and the top bar stays reachable.
 */
function Phone() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const sections = Array.from(root.querySelectorAll<HTMLElement>('main > section'));
    const nav = root.querySelector<HTMLElement>('main > nav');
    if (nav) nav.classList.add('vb-phone-nav');
    sections.forEach((section, index) => { section.dataset.reveal = index === 0 ? 'in' : ''; });
    if (!('IntersectionObserver' in window)) { sections.forEach((section) => { section.dataset.reveal = 'in'; }); return; }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        (entry.target as HTMLElement).dataset.reveal = 'in';
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0.12 });
    sections.slice(1).forEach((section) => observer.observe(section));
    const onScroll = () => nav?.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener('scroll', onScroll); };
  }, []);
  return <div ref={ref} className="vb-landing-phone" dangerouslySetInnerHTML={{ __html: MOBILE_HTML }} />;
}

/** Reduced motion, tablets and short screens: the same compositions as normal sections. */
function Stacked() {
  const refs = useRef<(HTMLDivElement | null)[]>([]);
  const [scale, setScale] = useState(() => Math.min(1, window.innerWidth / SCENE_W));
  useEffect(() => {
    const on = () => setScale(Math.min(1, window.innerWidth / SCENE_W));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  useEffect(() => {
    refs.current.forEach((el, i) => {
      if (el) bindScene(el, { hud: false, nav: i === 0 })(STACK[i]);
    });
  }, []);
  return (
    <div className="vb-stack">
      {STACK.map((p, i) => (
        <section key={p} className="vb-stack-section" style={{ height: SCENE_H * scale }}>
          <div className="vb-stack-box" style={{ transform: `scale(${scale})` }}>
            <div ref={(el) => { refs.current[i] = el; }} dangerouslySetInnerHTML={{ __html: SCENE_HTML }} />
          </div>
        </section>
      ))}
    </div>
  );
}

function LandingFooter({ onSignIn, signedIn }: { onSignIn: () => void; signedIn: boolean }) {
  return (
    <footer className="vb-landing-footer">
      <span>© {new Date().getFullYear()} VoidBox</span>
      <nav aria-label="Footer">
        <a href="/policies">About &amp; privacy</a>
        {!signedIn && <button type="button" onClick={onSignIn}>Sign in</button>}
      </nav>
    </footer>
  );
}
