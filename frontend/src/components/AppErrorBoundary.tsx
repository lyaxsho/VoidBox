import { Component, type ReactNode } from 'react';

/** Messages browsers use when a lazy page chunk can't be fetched (Chrome, Safari, Firefox). */
const CHUNK_ERROR = /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;
const RELOAD_KEY = 'vb-chunk-reload-at';

/**
 * After a deploy, a tab opened earlier asks for page files that no longer exist, and the app used to
 * go fully black. Reload once to pick up the new build; if it still fails, show a way out.
 */
export function reloadForNewBuild(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 30_000) return false; // already tried just now: don't loop
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { /* storage blocked: reload anyway, once per page view */ }
  window.location.reload();
  return true;
}

export const isChunkError = (error: unknown) => CHUNK_ERROR.test(String((error as Error)?.message ?? error));

export default class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    if (isChunkError(error) && reloadForNewBuild()) return;
    console.error('[app] crashed:', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 24, background: '#000', color: '#fff', fontFamily: 'Inter, system-ui, sans-serif', textAlign: 'center' }}>
        <div style={{ maxWidth: 360 }}>
          <h1 style={{ fontFamily: "'Playfair Display', Georgia, serif", fontWeight: 400, fontSize: 30, margin: '0 0 8px' }}>Something didn’t load</h1>
          <p style={{ color: 'rgba(255,255,255,.6)', fontSize: 14, margin: '0 0 20px' }}>VoidBox may have just updated, or the connection dropped. Reload to try again.</p>
          <button type="button" onClick={() => window.location.reload()}
            style={{ height: 44, padding: '0 22px', borderRadius: 28, border: 0, fontWeight: 600, fontSize: 14.5, color: '#0f0c1a', background: 'linear-gradient(180deg,#d4cdf8,#a89de9)', cursor: 'pointer' }}>Reload</button>
        </div>
      </main>
    );
  }
}
