// Loading skeletons for My Drops and Media, drawn in the same shapes as the real tiles and rows
// (shared shimmer: `.vb-skel` in index.css, still under reduced motion).
import type { ViewMode } from '../lib/viewMode';

const line = 'vb-skel rounded-full';
/** Art heights vary like the masonry does, so the page doesn't jump much when real tiles land. */
const ART = ['h-[112px] sm:h-[132px]', 'h-[150px] sm:h-[180px]', 'h-[112px] sm:h-[132px]', 'h-[132px] sm:h-[156px]', 'h-[150px] sm:h-[200px]'];
const NAME = ['w-3/4', 'w-1/2', 'w-2/3', 'w-4/5', 'w-3/5'];

/** One My Drops grid tile: art block, name, meta, star + menu dots. */
function TileSkeleton({ i, small }: { i: number; small?: boolean }) {
  return (
    <div className="rounded-[20px] border border-black/10 dark:border-white/10 bg-gradient-to-b from-black/[0.03] to-transparent dark:from-white/[0.06] dark:to-white/[0.012] overflow-hidden">
      <div className={`vb-skel rounded-t-[19px] ${small ? 'h-[72px] sm:h-[86px]' : ART[i % ART.length]}`} />
      <div className="flex items-center gap-1.5 px-3 py-2.5">
        <span className="flex-1 min-w-0 flex flex-col gap-1.5">
          <span className={`${line} h-3 ${NAME[i % NAME.length]}`} />
          {!small && <span className={`${line} h-2.5 w-2/5`} />}
        </span>
        {!small && <><span className="vb-skel size-6 rounded-[8px]" /><span className="vb-skel size-6 rounded-[8px]" /></>}
      </div>
    </div>
  );
}

/** One List / Details row: checkbox, icon tile, name + folder, then the detail columns (Details only). */
function RowSkeleton({ i, details }: { i: number; details: boolean }) {
  return (
    <div className="flex items-center gap-3 border-b border-black/[0.06] dark:border-white/[0.06] px-3 py-3 last:border-b-0">
      <span className="vb-skel size-[18px] rounded-[5px] shrink-0" />
      <span className="vb-skel size-9 rounded-[10px] shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className={`${line} h-3 ${NAME[i % NAME.length]} max-w-[320px]`} />
        <span className={`${line} h-2.5 w-20`} />
      </span>
      {details && <>
        <span className="vb-skel hidden h-5 w-11 rounded-full md:block" />
        <span className="vb-skel hidden h-5 w-16 rounded-full md:block" />
        <span className={`${line} hidden h-3 w-20 lg:block`} />
        <span className={`${line} hidden h-3 w-14 lg:block`} />
        <span className={`${line} hidden h-3 w-16 lg:block`} />
      </>}
      <span className="vb-skel size-7 rounded-[8px] shrink-0" />
    </div>
  );
}

/** My Drops while the list loads: matches the View menu choice (icon sizes, List or Details). */
export function DropsSkeleton({ view }: { view: ViewMode }) {
  if (view === 'list' || view === 'details') {
    return (
      <div role="status" aria-label="Loading your drops" className="rounded-[20px] border border-black/10 dark:border-white/10 overflow-hidden">
        {Array.from({ length: 9 }, (_, i) => <RowSkeleton key={i} i={i} details={view === 'details'} />)}
        <span className="sr-only">Loading your drops…</span>
      </div>
    );
  }
  const n = view === 'sm' ? 22 : view === 'md' ? 16 : view === 'xl' ? 6 : 10;
  return (
    <div role="status" aria-label="Loading your drops" className={`vb-skel-grid vb-size-${view}`}>
      {Array.from({ length: n }, (_, i) => <TileSkeleton key={i} i={i} small={view === 'sm' || view === 'md'} />)}
      <span className="sr-only">Loading your drops…</span>
    </div>
  );
}

/** Media while the first page loads: header line, month heading, square tiles (or rows in List/Details). */
export function MediaSkeleton({ view, cols }: { view: ViewMode; cols: string }) {
  if (view === 'list' || view === 'details') {
    return (
      <div role="status" aria-label="Loading media" className="flex flex-col gap-1">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2">
            <span className="vb-skel size-10 rounded-[8px] shrink-0" />
            <span className={`${line} h-3 ${NAME[i % NAME.length]} max-w-[360px]`} />
            <span className="flex-1" />
            {view === 'details' && <><span className={`${line} hidden h-3 w-14 md:block`} /><span className={`${line} hidden h-3 w-14 md:block`} /><span className={`${line} hidden h-3 w-20 md:block`} /></>}
          </div>
        ))}
        <span className="sr-only">Loading media…</span>
      </div>
    );
  }
  return (
    <div role="status" aria-label="Loading media" className="flex flex-col gap-3">
      <span className="flex items-center gap-2"><span className={`${line} h-4 w-32`} /><span className={`${line} h-3 w-6`} /></span>
      <div className={`grid gap-1.5 sm:gap-2 ${cols}`}>
        {Array.from({ length: 24 }, (_, i) => <span key={i} className="vb-skel block aspect-square rounded-[10px]" />)}
      </div>
      <span className="sr-only">Loading media…</span>
    </div>
  );
}
