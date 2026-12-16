import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { User } from '../hooks/useAuth';
import { PageType } from '../types';
import { usePendingPage } from '../hooks/usePendingPage';
import WarmTooltip from './approved/WarmTooltip/WarmTooltip';
import { Bell, ChevronLeft, ChevronRight, FileText, FolderOpen, Home, Image as ImageIcon, Info, LogIn, Moon, Sun, Trash2, Upload } from './icons';

/**
 * Desktop sidebar: a glass "spine" over the page.
 * Collapsed, an icon rail sits in a shape whose top and bottom flare out over the page content
 * (the page runs underneath; only the 72 px rail is reserved). Icons magnify like a dock and a
 * label chip types itself out beside the hovered one. Expanding ('[' or the toggle) retracts the
 * curves over 380 ms into a labelled panel; the page margin (--vb-side on <html>) follows each frame.
 * Shadow: idle, the page sits above the spine (inset shadow on the spine); hovered, keyboard
 * focused or expanded, the spine lifts and casts its shadow onto the page.
 * Links (Phase 5) slots into `items`: { id: 'links', href: '/links', label: 'Links', desc: 'Your shared links', icon: LinkIcon }.
 */

type Icon = typeof Home;
interface NavItem { id: PageType | 'trash' | 'links'; href: string; label: string; desc: string; icon: Icon; hint?: string }

const STEP = 52;        // nav pitch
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
    { id: 'home', href: '/dashboard', label: 'Dashboard', desc: 'Your vault at a glance', icon: Home },
    { id: 'upload', href: '/upload', label: 'Upload', desc: 'Add files to your vault', icon: Upload, hint: 'U' },
    { id: 'library', href: '/library', label: 'My Drops', desc: 'Browse your collection', icon: FolderOpen },
    { id: 'text', href: '/text', label: 'Notes', desc: 'Capture a thought', icon: FileText, hint: 'N' },
    { id: 'media', href: '/media', label: 'Media', desc: 'Explore your media', icon: ImageIcon, hint: 'M' },
    { id: 'trash', href: '/library?trash=1', label: 'Trash', desc: 'Recently deleted items', icon: Trash2 },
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
  const amount = useRef(expanded ? RANGE : 0);
  const frame = useRef(0);
  const [wide, setWide] = useState(expanded);

  const paint = useCallback((a: number) => {
    const root = rootRef.current;
    if (!root) return;
    const H = Math.max(1, root.clientHeight || window.innerHeight);
    const { t, w, edge, d, rim } = shape(a, H);
    root.style.setProperty('--t', t.toFixed(4));
    root.style.setProperty('--panel', `${w}px`);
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
    // Only the rail is reserved: the page runs on under the flared curves.
    document.documentElement.style.setProperty('--vb-side', `${w}px`);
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

  // ---- dock magnification + label chip ----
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
      el.style.transform = `translate(0,${shift}px) scale(${1 + 0.5 * w})`;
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

  const name = user ? ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.email) : '';
  const initials = user ? (`${(user.first_name?.[0] ?? '').toUpperCase()}${(user.last_name?.[0] ?? '').toUpperCase()}` || (user.email?.[0] ?? 'V').toUpperCase()) : '';
  const hotItem = hot >= 0 ? items[hot] : null;
  const svgRef = (i: number) => (el: SVGSVGElement | null) => { svgRefs.current[i] = el; };
  const shapeRef = (i: number) => (el: SVGPathElement | null) => { shapeRefs.current[i] = el; };

  const footRow = (Icon: Icon, label: string, onClick: (() => void) | undefined, extra?: React.ReactNode) => (
    <button type="button" className="vb-spine-item vb-spine-static" onClick={onClick} aria-label={label} title={wide ? undefined : label}>
      <span className="vb-spine-lens" aria-hidden="true" />
      <Icon size={20} className="vb-spine-ic" />{extra}
      <span className="vb-spine-perm" aria-hidden="true">{label.replace(/,.*/, '')}</span>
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
        <span className="vb-spine-mark font-serif italic" aria-hidden="true">vb</span>
        <img className="vb-spine-word" src={theme === 'dark' ? '/voidbox-wordmark-dark.png' : '/voidbox-wordmark-light.png'} alt="" width={384} height={384} />
      </Link>

      {onToggleCollapse && (
        <span className="vb-spine-toggle">
          {/* Same tooltip as IconAction, opening to the right so it never leaves the window. */}
          <WarmTooltip content={expanded ? 'Collapse sidebar' : 'Expand sidebar'} shortcut="[" side="right" radius={8} gap={8} popDuration={150} popBlur={1} popScale={0.98}
            longPress={500} surfaceColor="#ded8ee" inkColor="#1a1721" arrow={false} showFuse={false}>
            <button type="button" onClick={onToggleCollapse} aria-expanded={expanded} aria-label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
              className="vb-glass-pill grid size-8 place-items-center rounded-full text-black/55 hover:text-black dark:text-white/55 dark:hover:text-white">
              {expanded ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            </button>
          </WarmTooltip>
        </span>
      )}

      <nav ref={navRef} aria-label="Main" className="vb-spine-nav" style={{ height: items.length * STEP }}
        onPointerMove={onNavMove} onPointerLeave={reset}>
        {items.map((it, i) => {
          const active = shownPage === it.id;
          const Icon = it.icon;
          return (
            <Link key={it.id} to={it.href} ref={(el) => { itemRefs.current[i] = el; }}
              className={`vb-spine-item ${hot === i ? 'is-hot' : ''}`}
              style={{ top: i * STEP }}
              aria-current={active ? 'page' : undefined}
              aria-label={wide ? undefined : it.label}
              onClick={() => { if (it.id !== 'trash' && it.id !== 'links') setPending(it.id as PageType); }}
              onFocus={() => show(i, i * STEP + CENTER)}
              onBlur={reset}>
              <span className="vb-spine-lens" aria-hidden="true" />
              <Icon size={20} className="vb-spine-ic" />
              <span className="vb-spine-perm" aria-hidden={!wide}>{it.label}</span>
              {it.hint && <kbd className="vb-spine-kbd" aria-hidden="true">{it.hint}</kbd>}
            </Link>
          );
        })}
      </nav>

      <div className={`vb-spine-label vb-glass-pill ${hotItem ? 'show' : ''}`} aria-hidden="true" style={{ top: NAV_TOP + Math.max(0, hot) * STEP + CENTER }}>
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
            {onNotificationClick && footRow(Bell, unreadNotificationsCount ? `Notifications, ${unreadNotificationsCount} unread` : 'Notifications', onNotificationClick,
              unreadNotificationsCount > 0 ? <i className="vb-spine-dot" /> : null)}
            <button type="button" className="vb-spine-account" onClick={() => setProfileOpen?.(true)} aria-haspopup="dialog" aria-label="Account and settings" title={wide ? undefined : 'Account and settings'}>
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
