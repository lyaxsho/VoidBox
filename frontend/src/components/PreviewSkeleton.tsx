/** Placeholder shaped like the preview page (breadcrumb, viewer, title + details) while it loads. */
export default function PreviewSkeleton() {
  const bar = 'rounded-full bg-black/[0.07] dark:bg-white/[0.07]';
  return (
    <div role="status" aria-label="Loading preview" className="max-w-[1280px] mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6 motion-safe:animate-pulse">
      <div className="flex items-center gap-3.5">
        <span className="size-11 rounded-full bg-black/[0.07] dark:bg-white/[0.07]" />
        <span className={`${bar} h-4 w-24`} />
        <span className={`${bar} h-4 w-40`} />
        <span className="flex-1" />
        <span className="h-11 w-28 rounded-[14px] bg-black/[0.07] dark:bg-white/[0.07]" />
      </div>
      <div className="flex flex-col lg:flex-row gap-8">
        <div className="w-full lg:flex-[1.45] h-[300px] sm:h-[420px] rounded-[26px] border border-black/[0.06] dark:border-white/[0.06] bg-black/[0.05] dark:bg-white/[0.045]" />
        <div className="w-full lg:flex-1 flex flex-col gap-4 lg:pt-2.5">
          <span className="h-9 w-3/4 rounded-xl bg-black/[0.08] dark:bg-white/[0.08]" />
          <span className={`${bar} h-4 w-1/2`} />
          <div className="flex gap-2.5 mt-2"><span className="h-11 w-28 rounded-full bg-black/[0.07] dark:bg-white/[0.07]" /><span className="h-11 w-32 rounded-full bg-black/[0.07] dark:bg-white/[0.07]" /></div>
          <div className="mt-4 flex flex-col gap-3">
            {[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex gap-6"><span className={`${bar} h-3.5 w-20`} /><span className={`${bar} h-3.5 w-36`} /></div>)}
          </div>
        </div>
      </div>
      <span className="sr-only">Loading preview…</span>
    </div>
  );
}
