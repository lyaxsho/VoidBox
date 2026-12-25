import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import CliSteps from './CliSteps';
import { ChevronDown } from './icons';
import { BASE_URL } from '../lib/api';
import { apiSections, type ApiOp, type ApiSection } from '../lib/apiDocs';

const muted = 'text-black/60 dark:text-white/60';
const line = 'border-black/10 dark:border-white/[0.11]';
const h2 = 'mb-3.5 mt-11 scroll-mt-36 font-serif text-[29px] font-normal leading-tight lg:scroll-mt-24';

/** One address of the API; those that take fields open to show them. */
function Op({ op }: { op: ApiOp }) {
  const head = (
    <span className="grid min-h-[60px] flex-1 grid-cols-[62px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3.5 py-2.5 sm:grid-cols-[74px_minmax(0,1fr)_auto] sm:px-[18px]">
      <span className={`justify-self-start rounded-lg px-2 font-mono text-[12px] font-semibold leading-6 ${op.method === 'GET' ? 'bg-black/[0.045] dark:bg-white/[0.055]' : 'bg-[#6f64d6]/[0.12] text-[#5d52c4] dark:bg-[#cfc9ff]/[0.13] dark:text-[#cfc9ff]'}`}>{op.method}</span>
      <code className="font-mono text-[14.5px] font-medium [overflow-wrap:anywhere]">{op.path}</code>
      <span className={`flex items-center gap-1.5 text-[13px] ${muted}`}>{op.access}{op.fields.length > 0 && <ChevronDown size={16} className="transition-transform group-open:rotate-180 motion-reduce:transition-none" />}</span>
      <span className={`col-start-2 text-[14px] leading-snug ${muted}`}>{op.summary}</span>
    </span>
  );
  if (!op.fields.length) return <li className={`flex border-t first:border-t-0 ${line}`}>{head}</li>;
  return (
    <li className={`border-t first:border-t-0 ${line}`}>
      <details className="group">
        <summary className="flex cursor-pointer list-none hover:bg-black/[0.02] focus-visible:outline-offset-[-2px] dark:hover:bg-white/[0.03] [&::-webkit-details-marker]:hidden">{head}</summary>
        <dl className="px-3.5 pb-4 sm:px-[18px] sm:pb-5">
          {op.fields.map((f) => (
            <div key={f.name} className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-3.5 gap-y-1 border-t py-2.5 text-[14px] sm:grid-cols-[170px_110px_minmax(0,1fr)] ${line}`}>
              <dt className="font-mono text-[13.5px] font-medium [overflow-wrap:anywhere]">{f.name}</dt>
              <dd className={muted}>{f.type}</dd>
              {f.about && <dd className={`col-span-2 sm:col-span-1 ${muted}`}>{f.about}</dd>}
            </div>
          ))}
        </dl>
      </details>
    </li>
  );
}

/** /docs, open to everyone: how to start, the command line tool, and every address of the API. */
export default function DocsPage({ theme }: { theme: 'dark' | 'light' }) {
  const [sections, setSections] = useState<ApiSection[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [here, setHere] = useState('start');
  const load = useCallback(() => {
    setFailed(false);
    fetch(`${BASE_URL}/openapi.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((spec) => setSections(apiSections(spec)), () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const nav = [{ id: 'start', title: 'Start here' }, { id: 'cli', title: 'Command line' }, ...(sections ?? [])];
  // The section being read: the last heading above the top third of the window.
  useEffect(() => {
    const look = () => {
      const heads = [...document.querySelectorAll<HTMLElement>('[data-docs]')];
      const end = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const now = end ? heads[heads.length - 1] : heads.filter((h) => h.getBoundingClientRect().top < window.innerHeight / 3).pop();
      setHere(now?.id ?? 'start');
    };
    look();
    window.addEventListener('scroll', look, { passive: true });
    return () => window.removeEventListener('scroll', look);
  }, [sections]);
  // An address with #links opens there once its section exists.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (sections && id) document.getElementById(id)?.scrollIntoView();
  }, [sections]);

  const api = new URL(BASE_URL, window.location.origin).href;
  return (
    <div className="min-h-screen bg-white font-sans text-[16px] leading-relaxed text-[#0c0c0e] dark:bg-black dark:text-white">
      <header className={`sticky top-0 z-10 flex h-[66px] items-center gap-3 border-b bg-white px-4 font-medium dark:bg-black lg:px-7 ${line}`}>
        <img src={theme === 'dark' ? '/dark.png' : '/light.png'} alt="" className="size-[34px]" />VoidBox API
        <Link to="/" className={`ml-auto inline-flex min-h-[44px] items-center rounded-[14px] border px-4 text-[13.5px] hover:bg-black/[0.045] dark:hover:bg-white/[0.055] ${line}`}>Open VoidBox</Link>
      </header>
      <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] lg:grid-cols-[236px_minmax(0,1fr)]">
        <nav aria-label="Sections" className={`sticky top-[66px] z-[9] flex gap-1 self-start overflow-x-auto border-b bg-white px-3.5 py-2.5 text-[15px] [scrollbar-width:none] dark:bg-black lg:block lg:max-h-[calc(100vh-66px)] lg:overflow-y-auto lg:border-0 lg:pb-8 lg:pl-7 lg:pr-5 lg:pt-8 ${line}`}>
          {nav.map((s) => (
            <a key={s.id} href={`#${s.id}`} aria-current={here === s.id ? 'true' : undefined}
              className={`flex min-h-11 shrink-0 items-center rounded-[10px] px-3 ${here === s.id ? 'bg-[#6f64d6]/[0.12] font-medium dark:bg-[#cfc9ff]/[0.13]' : `${muted} hover:text-black dark:hover:text-white`}`}>{s.title}</a>
          ))}
        </nav>
        <main id="main-content" tabIndex={-1} className="min-w-0 px-[18px] pb-20 pt-7 outline-none lg:px-7 lg:pt-9">
          <h1 className="font-serif text-[38px] font-normal leading-[1.05] tracking-[-0.025em] lg:text-[48px]">VoidBox API</h1>
          <p className={`mt-2.5 max-w-[66ch] ${muted}`}>Upload, find and share your files from your own scripts. Everything the app does with files works here too.</p>

          <h2 id="start" data-docs className={`${h2} !mt-8`}>Start here</h2>
          <p className={`max-w-[66ch] ${muted}`}>1. Make a token in <Link to="/settings/developer" className="text-black underline underline-offset-4 dark:text-white">Settings, Developer</Link>. 2. Send it with every request, like this:</p>
          <pre className="mt-3.5 whitespace-pre-wrap rounded-[14px] bg-[#131318] px-[18px] py-4 font-mono text-[13.5px] leading-[1.65] text-[#ececf2] [overflow-wrap:anywhere]">curl <span className="text-[#b9b1f5]">{api}/mydrops</span>{' \\\n  -H "Authorization: Bearer vbp_…"'}</pre>

          <h2 id="cli" data-docs className={h2}>Command line</h2>
          <CliSteps />

          {sections?.map((s) => (
            <section key={s.id} aria-labelledby={s.id}>
              <h2 id={s.id} data-docs className={h2}>{s.title}</h2>
              <ul className={`overflow-hidden rounded-[18px] border ${line}`}>{s.ops.map((op) => <Op key={op.id} op={op} />)}</ul>
            </section>
          ))}
          {!sections && (failed ? (
            <div role="alert" className={`mt-11 flex flex-wrap items-center gap-3 rounded-[18px] border px-5 py-4 text-[14.5px] ${line}`}>
              <span className="min-w-[200px] flex-1">The list of addresses didn’t load.</span>
              <button type="button" onClick={load} className="h-11 rounded-full bg-black px-5 text-sm font-semibold text-white dark:bg-white dark:text-black">Try again</button>
            </div>
          ) : (
            <div role="status" aria-label="Loading the list of addresses" className="mt-11 grid gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="vb-skel h-[60px] rounded-[18px]" />)}</div>
          ))}
        </main>
      </div>
    </div>
  );
}
