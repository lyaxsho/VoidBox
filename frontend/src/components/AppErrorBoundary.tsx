import { Component, type CSSProperties, type ReactNode } from 'react';

/** Messages browsers use when a lazy page chunk can't be fetched (Chrome, Safari, Firefox), plus Vite's CSS preload. */
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;
const RELOAD_KEY = 'vb-chunk-reload-at';
let reloading = false;

/**
 * After a deploy, a tab opened earlier asks for page files that no longer exist, and the app used to
 * go fully black. Reload once to pick up the new build; if it still fails, show a way out.
 * Never reloads while offline: that would land on the browser's own offline page and lose the app.
 */
export function reloadForNewBuild(): boolean {
  if (reloading) return true;
  if (!navigator.onLine) return false;
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 30_000) return false; // already tried just now: don't loop
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { /* storage blocked: reload anyway, once per page view */ }
  reloading = true;
  window.location.reload();
  return true;
}

/** True when our server answers, so a failed chunk means a new deploy rather than a dropped connection. */
export async function networkReachable(): Promise<boolean> {
  if (!navigator.onLine) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('/', { method: 'HEAD', cache: 'no-store', signal: controller.signal });
    return res.status < 500;
  } catch { return false; } finally { clearTimeout(timer); }
}

/** Reload onto a new build only once the network is confirmed working. */
export async function reloadIfNewBuild(): Promise<boolean> {
  return (await networkReachable()) && reloadForNewBuild();
}

export const isChunkError = (error: unknown) => CHUNK_ERROR.test(String((error as Error)?.message ?? error));

type Mode = 'checking' | 'offline' | 'crash';
interface State { failed: boolean; mode: Mode; retrying: boolean; stillOffline: boolean }

const shell: CSSProperties = { minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, background: '#000', color: '#fff', fontFamily: 'Inter, system-ui, sans-serif', textAlign: 'center' };
const primary: CSSProperties = { height: 44, padding: '0 22px', borderRadius: 28, border: 0, fontWeight: 600, fontSize: 14.5, color: '#0f0c1a', background: 'linear-gradient(180deg,#d4cdf8,#a89de9)', cursor: 'pointer' };
const secondary: CSSProperties = { ...primary, color: '#fff', background: 'transparent', border: '1px solid rgba(255,255,255,.25)' };

export default class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, mode: 'crash', retrying: false, stillOffline: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failed: true, mode: isChunkError(error) ? 'checking' : 'crash', retrying: false };
  }

  componentDidMount() { window.addEventListener('online', this.onOnline); }
  componentWillUnmount() { window.removeEventListener('online', this.onOnline); }

  componentDidCatch(error: unknown) {
    if (isChunkError(error)) { void this.check(); return; }
    console.error('[app] crashed:', error);
  }

  /** Chunk failed: a new deploy if the network works (reload once), otherwise just offline. */
  private check = async () => {
    if (await networkReachable()) {
      if (reloadForNewBuild()) return;
      this.setState({ mode: 'crash' });
    } else {
      this.setState({ mode: 'offline' });
    }
  };

  private onOnline = () => { if (this.state.failed && this.state.mode === 'offline') void this.retry(); };

  /** Re-render in place once the network is back; a page that still can't load falls through to check(). */
  private retry = async () => {
    this.setState({ retrying: true });
    if (!(await networkReachable())) { this.setState({ retrying: false, stillOffline: true }); return; }
    this.setState({ failed: false, mode: 'crash', retrying: false, stillOffline: false });
  };

  private goBack = () => {
    const reset = () => this.setState({ failed: false, mode: 'crash', retrying: false, stillOffline: false });
    window.addEventListener('popstate', reset, { once: true });
    window.history.back();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { mode, retrying, stillOffline } = this.state;
    if (mode === 'checking') return <main role="status" aria-live="polite" style={shell}><span style={{ color: 'rgba(255,255,255,.6)', fontSize: 14 }}>Loading…</span></main>;
    if (mode === 'offline') {
      return (
        <main role="alert" style={shell}>
          <div style={{ maxWidth: 360 }}>
            <h1 style={{ fontFamily: "'Playfair Display', Georgia, serif", fontWeight: 400, fontSize: 30, margin: '0 0 8px' }}>You’re offline</h1>
            <p style={{ color: 'rgba(255,255,255,.6)', fontSize: 14, margin: '0 0 20px' }}>
              You’re offline. This page will load when you’re back online.
              {stillOffline && <><br />Still no connection. We’ll try again automatically.</>}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button type="button" onClick={() => void this.retry()} disabled={retrying} style={primary}>{retrying ? 'Checking…' : 'Retry'}</button>
              {window.history.length > 1 && <button type="button" onClick={this.goBack} style={secondary}>Go back</button>}
            </div>
          </div>
        </main>
      );
    }
    return (
      <main role="alert" style={shell}>
        <div style={{ maxWidth: 360 }}>
          <h1 style={{ fontFamily: "'Playfair Display', Georgia, serif", fontWeight: 400, fontSize: 30, margin: '0 0 8px' }}>Something didn’t load</h1>
          <p style={{ color: 'rgba(255,255,255,.6)', fontSize: 14, margin: '0 0 20px' }}>VoidBox may have just updated, or the connection dropped. Reload to try again.</p>
          <button type="button" onClick={() => window.location.reload()} style={primary}>Reload</button>
        </div>
      </main>
    );
  }
}
