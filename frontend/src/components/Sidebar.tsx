import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Glass } from './Glass';
import { User } from '../hooks/useAuth';
import { PageType } from '../types';
import { usePendingPage } from '../hooks/usePendingPage';
import WarmTooltip from './approved/WarmTooltip/WarmTooltip';
import { useTransferSummary, openTransfers } from '../lib/transfers';
import { modKey } from '../lib/keys';
import { Transfers, Bell, ChevronLeft, ChevronRight, FileText, FolderOpen, Home, Image as ImageIcon, Info, LinkIcon, LogIn, Moon, Search, Sun, Trash2, Upload } from './icons';

/**
 * Desktop sidebar: a glass "spine" over the page.
 * Collapsed, an icon rail sits in a shape whose top and bottom flare out over the page content
 * (the page runs underneath; only the 72 px rail is reserved). Icons magnify like a dock and a
 * label chip types itself out beside the hovered one. Expanding ('[' or the toggle) retracts the
 * curves over 380 ms into a labelled panel, which is how it starts; the page margin (inline on #main-content) follows each frame.
 * Shadow: idle, the page sits above the spine (inset shadow on the spine); hovered, keyboard
 * focused or expanded, the spine lifts and casts its shadow onto the page.
 */

type Icon = typeof Home;

/** Filled glyphs for the open page (evenodd: inner detail is cut out, not drawn over). */
const SOLID: Record<string, string> = {
  home: 'M3 10 12 3l9 7v11h-6v-6H9v6H3z',
  upload: 'M12 2.5 6.5 8h3.75v8h3.5V8h3.75zM4 15.5h2.5V19h11v-3.5H20v6H4z',
  library: 'M2.5 5.5A1.5 1.5 0 0 1 4 4h5.6L12 6.5h8A1.5 1.5 0 0 1 21.5 8v10.5A1.5 1.5 0 0 1 20 20H4a1.5 1.5 0 0 1-1.5-1.5z',
  text: 'M5 2.5h14A1.5 1.5 0 0 1 20.5 4v16a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 20V4A1.5 1.5 0 0 1 5 2.5zM8 7.25v1.5h8v-1.5zM8 11.25v1.5h8v-1.5zM8 15.25v1.5h5.5v-1.5z',
  media: 'M3.5 3.5h17a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1zM16 6.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 18l4.5-5.2 3.6 3.7 2.1-2.2L19 18z',
  trash: 'M9 2.5h6v2h5v2H4v-2h5zM5.5 8h13l-1 12.6a1.5 1.5 0 0 1-1.5 1.4H8a1.5 1.5 0 0 1-1.5-1.4zM9.75 11v7h1.5v-7zM12.75 11v7h1.5v-7z',
  policies: 'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19zM11.2 10.5v6.5h1.6v-6.5zM12 6.8a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z',
};
const Solid = ({ id }: { id: string }) => (
  <svg viewBox="0 0 24 24" width={20} height={20} aria-hidden="true" className="vb-spine-ic"><path d={SOLID[id]} fill="currentColor" fillRule="evenodd" /></svg>
);
interface NavItem { id: PageType | 'search'; href?: string; onClick?: () => void; label: string; desc: string; icon: Icon; hint?: string }

const PITCH = 52;       // nav pitch; tighter in a short window
const FOOT = 176;       // three rows under the nav (the Shortcuts row only shows where there is room)
const CENTER = 22;      // icon centre inside a 44 px item
const NAV_TOP = 140;
const RANGE = 150;      // rail 72 -> panel 222
const DURATION = 380;

function shape(a: number, H: number) {
  const t = a / RANGE;
  const w = 72 + a;
  const f = 116 * (1 - t) + 12 * t;
  const h = Math.min(136 * (1 - t) + 12 * t, H / 2);
  const edge = w + f;
  const curves = `C${edge - f * 0.6} 0 ${w} ${h * 0.47} ${w} ${h} V${H - h} C${w} ${H - h * 0.47} ${edge - f * 0.6} ${H} ${edge} ${H}`;
  return { t, w, edge, rim: `M${edge} 0 ${curves}`, d: `M0 0 H${edge} ${curves} H0 Z` };
}

/** Hover lens: VoidBox liquid glass. Always mounted so its refraction map is ready. */
const Lens = ({ radius }: { radius: number }) => (
  <Glass as="span" aria-hidden="true" radius={radius} bezel={12} strength={36} className="vb-spine-glass-lens" />
);

interface SidebarProps {
  currentPage: PageType;
  theme: 'dark' | 'light';
  user?: User | null;
  triggerLoginModal?: () => void;
  toggleTheme?: () => void;
  /** The account button was pressed: its menu opens at it. */
  onAccount?: (button: HTMLButtonElement) => void;
  accountOpen?: boolean;
  unreadNotificationsCount?: number;
  onNotificationClick?: () => void;
  onSearch?: () => void;
  onShortcuts?: () => void;
  /** Folder id being viewed in My Drops (My Drops stays lit inside folders). */
  activeFolder?: string | null;
}

const Sidebar: React.FC<SidebarProps> = ({
  currentPage, theme, user, triggerLoginModal, toggleTheme, onAccount, accountOpen = false,
  unreadNotificationsCount = 0, onNotificationClick, onSearch, onShortcuts,
}) => {
  // Expanded state lives here, not in App: toggling re-rendered the whole app on the tween's first
  // frame. Open with names until it is closed; remembered; '[' toggles.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('voidbox-sidebar-collapsed') === '1');
  const onToggleCollapse = useCallback(() => setCollapsed((c) => { localStorage.setItem('voidbox-sidebar-collapsed', c ? '0' : '1'); return !c; }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '[' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      onToggleCollapse();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('vb-toggle-sidebar', onToggleCollapse); // from the search window
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('vb-toggle-sidebar', onToggleCollapse); };
  }, [onToggleCollapse]);
  const [shownPage, setPending] = usePendingPage(currentPage);
  const transfers = useTransferSummary();
  const needsUser = transfers.pick + transfers.failed + transfers.asking;
  const expanded = !collapsed;

  const items: NavItem[] = user ? [
    { id: 'search', onClick: onSearch, label: 'Search', desc: 'Files, folders, notes and actions', icon: Search, hint: modKey('K') },
    { id: 'home', href: '/dashboard', label: 'Dashboard', desc: 'Your vault at a glance', icon: Home },
    { id: 'upload', href: '/upload', label: 'Upload', desc: 'Add files to your vault', icon: Upload, hint: 'U' },
    { id: 'library', href: '/library', label: 'My Drops', desc: 'Browse your collection', icon: FolderOpen },
    { id: 'text', href: '/text', label: 'Notes', desc: 'Capture a thought', icon: FileText, hint: 'N' },
    { id: 'media', href: '/media', label: 'Media', desc: 'Explore your media', icon: ImageIcon, hint: 'M' },
    { id: 'links', href: '/links', label: 'Links', desc: 'Your shared links', icon: LinkIcon },
    { id: 'trash', href: '/trash', label: 'Trash', desc: 'Recently deleted items', icon: Trash2 },
  ] : [
    { id: 'home', href: '/', label: 'Home', desc: 'Welcome to VoidBox', icon: Home },
    { id: 'upload', href: '/upload', label: 'Upload', desc: 'Drop a file, get a link', icon: Upload },
    { id: 'text', href: '/text', label: 'Notes', desc: 'Capture a thought', icon: FileText },
    { id: 'library', href: '/library', label: 'My Drops', desc: 'Browse your collection', icon: FolderOpen },
    { id: 'policies', href: '/policies', label: 'About', desc: 'How VoidBox keeps things private', icon: Info },
  ];

  // ---- shape: painted straight to the DOM each frame, no React render per frame ----
  const rootRef = useRef<HTMLElement>(null);
  const glassRef = useRef<HTMLDivElement>(null);
  const svgRefs = useRef<(SVGSVGElement | null)[]>([]);
  const shapeRefs = useRef<(SVGPathElement | null)[]>([]);
  const rimRefs = useRef<(SVGPathElement | null)[]>([]);
  const hitRef = useRef<HTMLSpanElement>(null);
  const toggleRef = useRef<HTMLSpanElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  const wordRef = useRef<HTMLImageElement>(null);
  const amount = useRef(expanded ? RANGE : 0);
  const frame = useRef(0);
  const [wide, setWide] = useState(expanded);

  const mainRef = useRef<HTMLElement | null>(null);
  const desktop = useRef(typeof window !== 'undefined' && matchMedia('(min-width: 1024px)').matches);
  const paint = useCallback((a: number) => {
    const root = rootRef.current;
    if (!root) return;
    const H = Math.max(1, root.clientHeight || window.innerHeight);
    const { t, w, edge, d, rim } = shape(a, H);
    // Only the few things that move are written, straight onto their elements: a custom property
    // on the <aside> restyled its whole subtree (400+ elements) every frame.
    if (hitRef.current) hitRef.current.style.width = `${w}px`;
    if (toggleRef.current) toggleRef.current.style.transform = `translate(${(158 * t).toFixed(2)}px, ${(-52 * t).toFixed(2)}px)`;
    if (markRef.current) markRef.current.style.opacity = String(Math.max(0, 1 - t * 2.5));
    if (wordRef.current) {
      wordRef.current.style.opacity = String(Math.min(1, Math.max(0, t * 2.5 - 1.5)));
      wordRef.current.style.transform = `translateX(${(75 * t).toFixed(2)}px)`; // (222-72)/2
      wordRef.current.style.pointerEvents = t > 0.9 ? 'auto' : 'none';
    }
    root.style.width = `${edge + 2}px`;
    if (glassRef.current) glassRef.current.style.clipPath = `path('${d}')`;
    svgRefs.current.forEach((svg) => {
      if (!svg) return;
      svg.setAttribute('viewBox', `0 0 ${edge + 2} ${H}`);
      svg.setAttribute('width', String(edge + 2));
      svg.setAttribute('height', String(H));
    });
    shapeRefs.current.forEach((p) => p?.setAttribute('d', d));
    rimRefs.current.forEach((p) => p?.setAttribute('d', rim));
    // Only the rail is reserved: the page runs on under the flared curves. Written straight onto
    // <main>: a custom property on <html> restyled the whole document every frame (the old lag).
    let main = mainRef.current;
    if (!main?.isConnected) main = mainRef.current = document.getElementById('main-content');
    if (main) main.style.marginLeft = desktop.current ? `${w}px` : '';
  }, []);

  useLayoutEffect(() => {
    paint(amount.current);
    const ro = new ResizeObserver(() => paint(amount.current));
    if (rootRef.current) ro.observe(rootRef.current);
    const mq = matchMedia('(min-width: 1024px)');
    const onMq = () => { desktop.current = mq.matches; paint(amount.current); };
    mq.addEventListener('change', onMq);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', onMq);
      cancelAnimationFrame(frame.current);
      if (mainRef.current) mainRef.current.style.marginLeft = '';
    };
  }, [paint]);

  const [step, setStep] = useState(PITCH);
  useLayoutEffect(() => {
    const fit = () => setStep(Math.max(44, Math.min(PITCH, Math.floor(((rootRef.current?.clientHeight || window.innerHeight) - NAV_TOP - FOOT) / items.length))));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [items.length]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!expanded) setWide(false);
    cancelAnimationFrame(frame.current);
    const from = amount.current, to = expanded ? RANGE : 0;
    const start = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : DURATION;
    // While the curves move, the blurred shadow layers sit out: re-rastering their Gaussian blurs
    // every frame was the remaining frame cost. They fade back in when the shape settles.
    rootRef.current?.classList.add('is-tweening');
    const tick = (now: number) => {
      const p = duration ? Math.min(1, (now - start) / duration) : 1;
      amount.current = from + (to - from) * (1 - Math.pow(1 - p, 3));
      paint(amount.current);
      if (p < 1) frame.current = requestAnimationFrame(tick);
      else {
        rootRef.current?.classList.remove('is-tweening');
        if (expanded) setWide(true);
      }
    };
    frame.current = requestAnimationFrame(tick);
  }, [expanded, paint]);

  // ---- dock magnification + label chip ----
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const [hot, setHot] = useState(-1);

  /** The item that had focus when the window was left. */
  const leftFrom = useRef<HTMLElement | null>(null);

  const show = (i: number, y: number) => {
    setHot(i);
    if (wide || expanded || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    itemRefs.current.forEach((el, j) => {
      if (!el) return;
      const dist = j * step + CENTER - y;
      const w = Math.exp(-Math.pow(dist / step, 2));
      const shift = Math.sign(dist) * Math.min(Math.abs(dist) / step, 1) * w * 22;
      el.style.transform = `translate(0,${shift}px) scale(${1 + 0.5 * w})`;
    });
  };
  const reset = () => {
    setHot(-1);
    itemRefs.current.forEach((el) => { if (el) el.style.transform = ''; });
  };
  useEffect(() => { reset(); }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps
  const [footHot, setFootHot] = useState<string | null>(null);

  const onNavMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const nav = navRef.current;
    if (!nav) return;
    // The app shell is CSS-zoomed: convert the pointer from screen px into the rail's own px.
    const rect = nav.getBoundingClientRect();
    const scale = nav.offsetHeight ? rect.height / nav.offsetHeight : 1;
    const y = (e.clientY - rect.top) / scale;
    show(Math.max(0, Math.min(items.length - 1, Math.round((y - CENTER) / step))), y);
  };

  // ---- shadow: who is on top (keyboard focus counts; a mouse click leaving focus behind does not) ----
  const [hover, setHover] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const engaged = hover || focusIn || expanded;

  const name = user ? ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.email) : '';
  const initials = user ? (`${(user.first_name?.[0] ?? '').toUpperCase()}${(user.last_name?.[0] ?? '').toUpperCase()}` || (user.email?.[0] ?? 'V').toUpperCase()) : '';
  const hotItem = hot >= 0 && !wide && !expanded ? items[hot] : null;
  const svgRef = (i: number) => (el: SVGSVGElement | null) => { svgRefs.current[i] = el; };
  const shapeRef = (i: number) => (el: SVGPathElement | null) => { shapeRefs.current[i] = el; };

  const footRow = (Icon: Icon, label: string, onClick: (() => void) | undefined, extra?: React.ReactNode, hint?: string) => (
    <button type="button" className={`vb-spine-item vb-spine-static ${hint ? 'vb-spine-roomy' : ''} ${footHot === label ? 'is-hot' : ''}`} onClick={onClick} aria-label={label} title={wide ? undefined : label}
      onPointerEnter={() => setFootHot(label)} onPointerLeave={() => setFootHot(null)}>
      <Lens radius={wide ? 14 : 16} />
      <Icon size={20} className="vb-spine-ic" />{extra}
      <span className="vb-spine-perm" aria-hidden="true">{label.replace(/,.*/, '')}</span>
      {hint && <kbd className="vb-spine-kbd" aria-hidden="true">{hint}</kbd>}
    </button>
  );

  return (
    <aside
      ref={rootRef}
      aria-label="Sidebar"
      className={`vb-spine ${wide ? 'is-wide' : ''}`}
      data-engaged={engaged ? '' : undefined}
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') setHover(true); }}
      onPointerLeave={() => setHover(false)}
      onFocus={(e) => { if ((e.target as HTMLElement).matches(':focus-visible')) setFocusIn(true); }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setFocusIn(false); }}
    >
      <span ref={hitRef} className="vb-spine-hit" aria-hidden="true" />
      <span className={`vb-spine-scrim ${hotItem ? 'show' : ''}`} aria-hidden="true" />
      {/* Lifted: the shape's shadow, drawn only outside the shape, falls on the page. */}
      <svg ref={svgRef(0)} className="vb-spine-lift" aria-hidden="true">
        <defs>
          <mask id="vb-spine-outside" maskUnits="userSpaceOnUse" x="-200" y="-200" width="4000" height="8000">
            <rect x="-200" y="-200" width="4000" height="8000" fill="#fff" />
            <path ref={shapeRef(0)} fill="#000" />
          </mask>
          <filter id="vb-spine-b9" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur stdDeviation="9" /></filter>
          <filter id="vb-spine-b25" x="-50%" y="-20%" width="200%" height="140%"><feGaussianBlur stdDeviation="25" /></filter>
        </defs>
        <g mask="url(#vb-spine-outside)">
          <path ref={shapeRef(1)} className="vb-spine-cast1" transform="translate(9 2)" filter="url(#vb-spine-b9)" />
          <path ref={shapeRef(2)} className="vb-spine-cast2" transform="translate(22 5)" filter="url(#vb-spine-b25)" />
        </g>
      </svg>

      {/* The surface: VoidBox glass, clipped to the spine. */}
      <div ref={glassRef} className="vb-spine-glass" aria-hidden="true" />

      {/* Idle: the page's shadow on the spine (inside its right edge), plus the edge line. */}
      <svg ref={svgRef(1)} className="vb-spine-art" aria-hidden="true">
        <defs>
          <clipPath id="vb-spine-clip"><path ref={shapeRef(3)} /></clipPath>
          <filter id="vb-spine-b8" x="-50%" y="-10%" width="200%" height="120%"><feGaussianBlur stdDeviation="8" /></filter>
        </defs>
        <g clipPath="url(#vb-spine-clip)" className="vb-spine-inset">
          <path ref={(el) => { rimRefs.current[0] = el; }} fill="none" strokeWidth="28" filter="url(#vb-spine-b8)" />
        </g>
        <path ref={(el) => { rimRefs.current[1] = el; }} className="vb-spine-edge" fill="none" />
      </svg>

      <Link to={user ? '/dashboard' : '/'} className="vb-spine-logo" aria-label="VoidBox home" onClick={() => setPending('home')}>
        <span ref={markRef} className="vb-spine-mark font-serif italic" aria-hidden="true">vb</span>
        <img ref={wordRef} className="vb-spine-word" src={theme === 'dark' ? '/voidbox-wordmark-dark.png' : '/voidbox-wordmark-light.png'} alt="" width={384} height={384} />
      </Link>

      {onToggleCollapse && (
        <span ref={toggleRef} className="vb-spine-toggle">
          {/* Same tooltip as IconAction, opening to the right so it never leaves the window. */}
          <WarmTooltip content={expanded ? 'Collapse sidebar' : 'Expand sidebar'} shortcut="[" side="right" radius={8} gap={8} popDuration={150} popBlur={1} popScale={0.98}
            longPress={500} surfaceColor="#ded8ee" inkColor="#1a1721" arrow={false} showFuse={false}>
            <button type="button" onClick={onToggleCollapse} aria-expanded={expanded} aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
              className="vb-hit vb-glass-pill grid size-8 place-items-center rounded-full text-black/55 hover:text-black dark:text-white/55 dark:hover:text-white">
              {expanded ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
          </WarmTooltip>
        </span>
      )}

      <nav ref={navRef} aria-label="Main" className="vb-spine-nav" style={{ height: items.length * step }}
        onPointerMove={onNavMove} onPointerLeave={reset}>
        {items.map((it, i) => {
          const active = shownPage === it.id;
          const Icon = it.icon;
            const common = {
              className: `vb-spine-item ${hot === i ? 'is-hot' : ''}`,
              style: { top: i * step },
              'aria-label': wide ? undefined : it.label,
              // Keyboard focus only, and not the focus a browser gives back when you return to the window.
              onFocus: (e: React.FocusEvent<HTMLElement>) => {
                const returned = leftFrom.current === e.currentTarget;
                leftFrom.current = null;
                if (!returned && e.currentTarget.matches(':focus-visible')) show(i, i * step + CENTER);
              },
              onBlur: (e: React.FocusEvent<HTMLElement>) => {
                leftFrom.current = document.activeElement === e.currentTarget ? e.currentTarget : null;
                if (!hover) reset();
              },
            };
            const inner = (
              <>
                <Lens radius={wide ? 14 : 16} />
                {active && SOLID[it.id] ? <Solid id={it.id} /> : <Icon size={20} className="vb-spine-ic" strokeWidth={active ? 2.4 : undefined} />}
                <span className="vb-spine-perm" aria-hidden={!wide}>{it.label}</span>
                {it.hint && <kbd className="vb-spine-kbd" aria-hidden="true">{it.hint}</kbd>}
              </>
            );
            if (it.onClick) return (
              <button key={it.id} type="button" ref={(el) => { itemRefs.current[i] = el; }} {...common} aria-haspopup="dialog"
                onClick={(e) => { if (e.detail) e.currentTarget.blur(); it.onClick?.(); }}>{inner}</button>
            );
            return (
              <Link key={it.id} to={it.href!} ref={(el) => { itemRefs.current[i] = el; }} {...common}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => { setPending(it.id as PageType); if (e.detail) e.currentTarget.blur(); }}>{inner}</Link>
            );
        })}
      </nav>

      <div className={`vb-spine-label ${hotItem ? 'show' : ''}`} aria-hidden="true" style={{ top: NAV_TOP + Math.max(0, hot) * step + CENTER }}>
        {hotItem && (
          <React.Fragment key={hot}>
            <strong>{[...hotItem.label].map((c, j) => <span key={j} style={{ animationDelay: `${j * 19}ms` }}>{c === ' ' ? ' ' : c}</span>)}</strong>
            <small>{hotItem.desc}</small>
          </React.Fragment>
        )}
      </div>

      <div className="vb-spine-foot">
        {user ? (
          <>
            {onShortcuts && footRow(Info, 'Shortcuts', onShortcuts, null, '?')}
            {footRow(Transfers, transfers.active ? `Transfers, ${transfers.active} active` : needsUser ? `Transfers, ${needsUser} need you` : 'Transfers', openTransfers,
              transfers.active || needsUser ? <i className="vb-spine-dot" /> : null)}
            {onNotificationClick && footRow(Bell, unreadNotificationsCount ? `Notifications, ${unreadNotificationsCount} unread` : 'Notifications', onNotificationClick,
              unreadNotificationsCount > 0 ? <i className="vb-spine-dot" /> : null)}
            <button type="button" className={`vb-spine-account ${footHot === 'account' ? 'is-hot' : ''}`} onPointerEnter={() => setFootHot('account')} onPointerLeave={() => setFootHot(null)} onClick={(e) => onAccount?.(e.currentTarget)} aria-haspopup="menu" aria-expanded={accountOpen} aria-label="Account and settings" title={wide ? undefined : 'Account and settings'}>
              <Lens radius={wide ? 14 : 16} />
              {user.photo_url ? <img src={user.photo_url} alt="" className="vb-spine-avatar object-cover" /> : <span className="vb-spine-avatar">{initials}</span>}
              <span className="vb-spine-who" aria-hidden="true">
                <span>{name}</span>
                <small>{user.email && user.email !== name ? user.email : 'Account & settings'}</small>
              </span>
            </button>
          </>
        ) : (
          <>
            {toggleTheme && footRow(theme === 'dark' ? Sun : Moon, theme === 'dark' ? 'Light theme' : 'Dark theme', () => toggleTheme())}
            {footRow(LogIn, 'Sign in', triggerLoginModal)}
          </>
        )}
      </div>
    </aside>
  );
};

export default Sidebar;
