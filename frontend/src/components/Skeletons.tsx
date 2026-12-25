// Loading skeletons for My Drops and Media, drawn in the same shapes as the real tiles and rows
// (shared shimmer: `.vb-skel` in index.css, still under reduced motion).
import type { ViewMode } from '../lib/viewMode';

const line = 'vb-skel rounded-full';
const NAME = ['w-3/4', 'w-1/2', 'w-2/3', 'w-4/5', 'w-3/5'];

/** One My Drops card: the picture's place, then name and details, as tall as the real one. */
function TileSkeleton({ i }: { i: number }) {
  return (
    <div className="overflow-hidden rounded-[20px] border border-black/10 dark:border-white/10">
      <div className="vb-skel aspect-[4/3]" />
      <div className="px-[13px] pb-[3px] pt-[9px]">
        <span className="flex h-5 items-center"><span className={`${line} h-3 ${NAME[i % NAME.length]}`} /></span>
        <span className="-mt-px flex h-[42px] items-center"><span className={`${line} h-2.5 w-1/2`} /></span>
      </div>
    </div>
  );
}

/** One List row (FileRows): tick, picture, name, then type, size and date; on a phone those go under the name. */
function ListRowSkeleton({ i }: { i: number }) {
  return (
    <div className="vb-row !cursor-default hover:!bg-transparent">
      <span className="vb-skel size-[27px] rounded-[8px]" /><span className="vb-skel size-[42px] rounded-[11px]" />
      <span className="flex min-w-0 flex-col gap-2"><span className={`${line} h-3 ${NAME[i % NAME.length]} max-w-[320px]`} /><span className={`${line} h-2.5 w-1/2 min-[701px]:hidden`} /></span>
      <span className="vb-row-c"><span className={`${line} block h-3 w-10`} /></span><span className="vb-row-c"><span className={`${line} block h-3 w-14`} /></span><span className="vb-row-c"><span className={`${line} block h-3 w-20`} /></span>
      <span />
    </div>
  );
}

/** One Details row: checkbox, icon tile, name + folder, then the detail columns. */
function RowSkeleton({ i }: { i: number }) {
  return (
    <div className="flex items-center gap-3 border-b border-black/[0.06] dark:border-white/[0.06] px-3 py-3 last:border-b-0">
      <span className="vb-skel size-[18px] rounded-[5px] shrink-0" />
      <span className="vb-skel size-9 rounded-[10px] shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className={`${line} h-3 ${NAME[i % NAME.length]} max-w-[320px]`} />
        <span className={`${line} h-2.5 w-20`} />
      </span>
      <span className="vb-skel hidden h-5 w-11 rounded-full md:block" />
      <span className="vb-skel hidden h-5 w-16 rounded-full md:block" />
      <span className={`${line} hidden h-3 w-20 lg:block`} />
      <span className={`${line} hidden h-3 w-14 lg:block`} />
      <span className={`${line} hidden h-3 w-16 lg:block`} />
      <span className="vb-skel size-7 rounded-[8px] shrink-0" />
    </div>
  );
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="vb-rows">
      {Array.from({ length: 9 }, (_, i) => <ListRowSkeleton key={i} i={i} />)}
      <span className="sr-only">{label}…</span>
    </div>
  );
}

/** My Drops while the list loads: matches the View menu choice (icon sizes, List or Details). */
export function DropsSkeleton({ view }: { view: ViewMode }) {
  if (view === 'list') return <ListSkeleton label="Loading your drops" />;
  if (view === 'details') {
    return (
      <div role="status" aria-label="Loading your drops" className="rounded-[20px] border border-black/10 dark:border-white/10 overflow-hidden">
        {Array.from({ length: 9 }, (_, i) => <RowSkeleton key={i} i={i} />)}
        <span className="sr-only">Loading your drops…</span>
      </div>
    );
  }
  const n = view === 'sm' ? 22 : view === 'md' ? 16 : view === 'xl' ? 6 : 10;
  return (
    <div role="status" aria-label="Loading your drops" className={`vb-cards vb-size-${view}`}>
      {Array.from({ length: n }, (_, i) => <TileSkeleton key={i} i={i} />)}
      <span className="sr-only">Loading your drops…</span>
    </div>
  );
}

/** The Links page while its list loads: rows with a tick, an icon and three lines. */
export function LinksSkeleton() {
  return (
    <div role="status" aria-label="Loading links">
      <ul aria-hidden="true" className="vbl-list !mt-0">
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="vbl-row vbl-link">
            <span className="vbl-tick !cursor-default" /><span className="vbl-ic vb-skel" />
            <span className="vbm-row-t gap-[9px] py-[3px]"><span className={`${line} h-3 ${NAME[(i + 1) % NAME.length]} max-w-[420px]`} /><span className={`${line} h-2.5 ${NAME[i % NAME.length]} max-w-[560px]`} /><span className={`${line} h-5 w-[150px]`} /></span>
          </li>
        ))}
      </ul>
      <span className="sr-only">Loading links…</span>
    </div>
  );
}

/** Media while the first page loads: header line, month heading, square tiles (or rows in List/Details). */
export function MediaSkeleton({ view, cols }: { view: ViewMode; cols: string }) {
  if (view === 'list') return <ListSkeleton label="Loading media" />;
  if (view === 'details') {
    return (
      <div role="status" aria-label="Loading media" className="flex flex-col gap-1">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-3 py-2">
            <span className="vb-skel size-10 rounded-[8px] shrink-0" />
            <span className={`${line} h-3 ${NAME[i % NAME.length]} max-w-[360px]`} />
            <span className="flex-1" />
            <span className={`${line} hidden h-3 w-14 md:block`} /><span className={`${line} hidden h-3 w-14 md:block`} /><span className={`${line} hidden h-3 w-20 md:block`} />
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
