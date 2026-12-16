import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { User } from '../hooks/useAuth';
import { PageType } from '../types';
import { usePendingPage } from '../hooks/usePendingPage';

/**
 * Desktop sidebar: a sculpted "spine" (sidebar v7).
 * Collapsed, an icon rail sits in an SVG shape whose top and bottom flare outwards; icons magnify
 * like a dock and a label types itself out beside the hovered one. Expanding ('[' or the toggle)
 * retracts the curves over 380 ms into a compact panel with permanent labels. The page margin
 * (--vb-side on <html>) follows the shape frame by frame.
 * Shadow: idle, the page sits above the spine (inner shadow on the spine); hovered, focused or
 * expanded, the spine lifts and casts its shadow onto the page.
 */

interface NavItem { id: PageType | 'trash' | 'links'; href: string; label: string; desc: string; d: string }

const P = {
  home: 'M3 10 12 3 21 10V21H15V14H9V21H3Z',
  upload: 'M12 16V3M6 9 12 3 18 9M4 17V21H20V17',
  drops: 'M3 6H10L13 9H21V20H3Z',
  notes: 'M5 3H19V21H5ZM8 8H16M8 12H16M8 16H14',
  media: 'M3 4H21V20H3ZM3 17 9 11 14 16 17 13 21 17',
  trash: 'M3 6H21M9 6V3H15V6M6 6 7 21H17L18 6M10 10V17M14 10V17',
  links: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
  about: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 11V16M12 7.6V8',
  bell: 'M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9ZM10 20a2 2 0 0 0 4 0',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2V4M12 20V22M4.9 4.9 6.3 6.3M17.7 17.7 19.1 19.1M2 12H4M20 12H22M4.9 19.1 6.3 17.7M17.7 6.3 19.1 4.9',
  moon: 'M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0',
};

// Geometry from the approved mockup (voidbox-sidebar-v7.html).
const STEP = 52;        // nav pitch
const CENTER = 22;      // icon centre inside a 44 px item
const NAV_TOP = 130;
const RANGE = 150;      // panel grows 72 -> 222
const DURATION = 380;

function shape(a: number, H: number) {
  const t = a / RANGE;
  const w = 72 + a;
  const f = 116 * (1 - t) + 12 * t;
  const h = Math.min(136 * (1 - t) + 12 * t, H / 2);
  const edge = w + f;
  const d = `M0 0 H${edge} C${edge - f * 0.6} 0 ${w} ${h * 0.47} ${w} ${h} V${H - h} C${w} ${H - h * 0.47} ${edge - f * 0.6} ${H} ${edge} ${H} H0 Z`;
  // Right edge only: stroked and blurred inside the shape for the "page above the spine" shadow.
  const rim = `M${edge} 0 C${edge - f * 0.6} 0 ${w} ${h * 0.47} ${w} ${h} V${H - h} C${w} ${H - h * 0.47} ${edge - f * 0.6} ${H} ${edge} ${H}`;
  return { t, edge, d, rim };
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
);

interface SidebarProps {
  currentPage: PageType;
  theme: 'dark' | 'light';
  user?: User | null;
  triggerLoginModal?: () => void;
  toggleTheme?: () => void;
  setProfileOpen?: (open: boolean) => void;
  unreadNotificationsCount?: number;
  onNotificationClick?: () => void;
  /** Folder id being viewed in My Drops (My Drops stays lit inside folders). */
  activeFolder?: string | null;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({
  currentPage, theme, user, triggerLoginModal, toggleTheme, setProfileOpen,
  unreadNotificationsCount = 0, onNotificationClick, collapsed = true, onToggleCollapse,
}) => {
  const [shownPage, setPending] = usePendingPage(currentPage);
  const expanded = !collapsed;

  const items: NavItem[] = user ? [
    { id: 'home', href: '/dashboard', label: 'Dashboard', desc: 'Your vault at a glance', d: P.home },
    { id: 'upload', href: '/upload', label: 'Upload', desc: 'Add files to your vault', d: P.upload },
    { id: 'library', href: '/library', label: 'My Drops', desc: 'Browse your collection', d: P.drops },
    { id: 'text', href: '/text', label: 'Notes', desc: 'Capture a thought', d: P.notes },
    { id: 'media', href: '/media', label: 'Media', desc: 'Explore your media', d: P.media },
    { id: 'trash', href: '/library?trash=1', label: 'Trash', desc: 'Recently deleted items', d: P.trash },
  ] : [
    { id: 'home', href: '/', label: 'Home', desc: 'Welcome to VoidBox', d: P.home },
    { id: 'upload', href: '/upload', label: 'Upload', desc: 'Drop a file, get a link', d: P.upload },
    { id: 'text', href: '/text', label: 'Notes', desc: 'Capture a thought', d: P.notes },
    { id: 'library', href: '/library', label: 'My Drops', desc: 'Browse your collection', d: P.drops },
    { id: 'policies', href: '/policies', label: 'About', desc: 'How VoidBox keeps things private', d: P.about },
  ];

  // ---- shape: painted straight to the DOM each frame, no React render per frame ----
  const rootRef = useRef<HTMLElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const fillRef = useRef<SVGPathElement>(null);
  const clipRef = useRef<SVGPathElement>(null);
  const rimRef = useRef<SVGPathElement>(null);
  const amount = useRef(expanded ? RANGE : 0);
  const frame = useRef(0);
  const [wide, setWide] = useState(expanded);

  const paint = useCallback((a: number) => {
    const root = rootRef.current, svg = svgRef.current;
    if (!root || !svg) return;
    const H = Math.max(1, root.clientHeight || window.innerHeight);
    const { t, edge, d, rim } = shape(a, H);
    root.style.setProperty('--panel', `${72 + a}px`);
    root.style.setProperty('--toggle', `${90 + 88 * t}px`);
    root.style.width = `${edge + 2}px`;
    svg.setAttribute('viewBox', `0 0 ${edge + 2} ${H}`);
    svg.setAttribute('width', String(edge + 2));
    svg.setAttribute('height', String(H));
    fillRef.current?.setAttribute('d', d);
    clipRef.current?.setAttribute('d', d);
    rimRef.current?.setAttribute('d', rim);
    document.documentElement.style.setProperty('--vb-side', `${edge}px`);
  }, []);

  useLayoutEffect(() => {
    paint(amount.current);
    const ro = new ResizeObserver(() => paint(amount.current));
    if (rootRef.current) ro.observe(rootRef.current);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame.current);
      document.documentElement.style.removeProperty('--vb-side');
    };
  }, [paint]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!expanded) setWide(false);
    cancelAnimationFrame(frame.current);
    const from = amount.current, to = expanded ? RANGE : 0;
    const start = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : DURATION;
    const tick = (now: number) => {
      const p = duration ? Math.min(1, (now - start) / duration) : 1;
      amount.current = from + (to - from) * (1 - Math.pow(1 - p, 3));
      paint(amount.current);
      if (p < 1) frame.current = requestAnimationFrame(tick);
      else if (expanded) setWide(true);
    };
    frame.current = requestAnimationFrame(tick);
  }, [expanded, paint]);

  // ---- dock magnification + label ----
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<(HTMLAnchorElement | null)[]>([]);
  const [hot, setHot] = useState(-1);

  const show = (i: number, y: number) => {
    if (wide || expanded) return;
    setHot(i);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    itemRefs.current.forEach((el, j) => {
      if (!el) return;
      const dist = j * STEP + CENTER - y;
      const w = Math.exp(-Math.pow(dist / STEP, 2));
      const shift = Math.sign(dist) * Math.min(Math.abs(dist) / STEP, 1) * w * 22;
      el.style.transform = `translate(0,${shift}px) scale(${1 + 0.65 * w})`;
    });
  };
  const reset = () => {
    setHot(-1);
    itemRefs.current.forEach((el) => { if (el) el.style.transform = ''; });
  };
  useEffect(() => { reset(); }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  const onNavMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const y = e.clientY - (navRef.current?.getBoundingClientRect().top ?? 0);
    show(Math.max(0, Math.min(items.length - 1, Math.round((y - CENTER) / STEP))), y);
  };

  // ---- shadow: who is on top (keyboard focus counts; a mouse click leaving focus behind does not) ----
  const [hover, setHover] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const engaged = hover || focusIn || expanded;

  const activeId = shownPage;
  const name = user ? ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.email) : '';
  const initials = user ? (`${(user.first_name?.[0] ?? '').toUpperCase()}${(user.last_name?.[0] ?? '').toUpperCase()}` || (user.email?.[0] ?? 'V').toUpperCase()) : '';
  const hotItem = hot >= 0 ? items[hot] : null;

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
      <svg ref={svgRef} className="vb-spine-svg" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="vb-spine-fill" x2="1" y2="1">
            <stop className="vb-spine-s1" />
            <stop className="vb-spine-s2" offset="1" />
          </linearGradient>
          <clipPath id="vb-spine-clip"><path ref={clipRef} /></clipPath>
          <filter id="vb-spine-blur" x="-50%" y="-10%" width="200%" height="120%"><feGaussianBlur stdDeviation="9" /></filter>
        </defs>
        <path ref={fillRef} className="vb-spine-shape" fill="url(#vb-spine-fill)" />
        <g clipPath="url(#vb-spine-clip)" className="vb-spine-inset">
          <path ref={rimRef} fill="none" strokeWidth="30" filter="url(#vb-spine-blur)" />
        </g>
      </svg>

      <Link to={user ? '/dashboard' : '/'} className="vb-spine-logo" aria-label="VoidBox home" onClick={() => setPending('home')}>vb.</Link>

      {onToggleCollapse && (
        <button type="button" className="vb-spine-toggle" onClick={onToggleCollapse}
          aria-expanded={expanded} aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'} title={`${expanded ? 'Collapse' : 'Expand'} sidebar ( [ )`}>
          {expanded ? '«' : '»'}
        </button>
      )}

      <nav ref={navRef} aria-label="Main" className="vb-spine-nav" style={{ height: items.length * STEP }}
        onPointerMove={onNavMove} onPointerLeave={reset}>
        {items.map((it, i) => {
          const active = activeId === it.id;
          return (
            <Link key={it.id} to={it.href} ref={(el) => { itemRefs.current[i] = el; }}
              className={`vb-spine-item ${hot === i ? 'is-hot' : ''}`}
              style={{ top: i * STEP }}
              aria-current={active ? 'page' : undefined}
              aria-label={wide ? undefined : it.label}
              onClick={() => { if (it.id !== 'trash' && it.id !== 'links') setPending(it.id as PageType); }}
              onFocus={() => show(i, i * STEP + CENTER)}
              onBlur={reset}>
              <Icon d={it.d} />
              <span className="vb-spine-perm" aria-hidden={!wide}>{it.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className={`vb-spine-label ${hotItem ? 'show' : ''}`} aria-hidden="true" style={{ top: NAV_TOP + Math.max(0, hot) * STEP + 1 }}>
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
            {onNotificationClick && (
              <button type="button" className="vb-spine-item vb-spine-static" onClick={onNotificationClick}
                aria-label={unreadNotificationsCount ? `Notifications, ${unreadNotificationsCount} unread` : 'Notifications'} title={wide ? undefined : 'Notifications'}>
                <Icon d={P.bell} />
                {unreadNotificationsCount > 0 && <i className="vb-spine-dot" />}
                <span className="vb-spine-perm" aria-hidden="true">Notifications</span>
              </button>
            )}
            <button type="button" className="vb-spine-account" onClick={() => setProfileOpen?.(true)} aria-haspopup="dialog" aria-label="Account and settings">
              {user.photo_url ? <img src={user.photo_url} alt="" className="vb-spine-avatar" /> : <span className="vb-spine-avatar">{initials}</span>}
              <span className="vb-spine-who" aria-hidden="true">{name}<small>Account &amp; settings</small></span>
            </button>
          </>
        ) : (
          <>
            {toggleTheme && (
              <button type="button" className="vb-spine-item vb-spine-static" onClick={() => toggleTheme()} aria-label="Change theme" title={wide ? undefined : 'Change theme'}>
                <Icon d={theme === 'dark' ? P.sun : P.moon} />
                <span className="vb-spine-perm" aria-hidden="true">{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
              </button>
            )}
            <button type="button" className="vb-spine-item vb-spine-static" onClick={triggerLoginModal} aria-label="Sign in" title={wide ? undefined : 'Sign in'}>
              <Icon d={P.user} />
              <span className="vb-spine-perm" aria-hidden="true">Sign in</span>
            </button>
          </>
        )}
      </div>
    </aside>
  );
};

export default Sidebar;
