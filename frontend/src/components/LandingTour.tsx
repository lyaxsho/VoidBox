import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useReducedMotion } from 'framer-motion';
import ScrollStack, { ScrollStackItem } from './approved/ScrollStack/ScrollStack';
import ScrollExpand from './approved/ScrollExpand/ScrollExpand';
import ScrollReveal from './approved/ScrollReveal/ScrollReveal';
import NeonGlyphs from './approved/NeonGlyphs/NeonGlyphs';
import WarpText from './approved/WarpText/WarpText';

const features = [
  { title: 'File storage', body: 'Choose Standard or Secure Upload and set an expiry for each drop.', route: '/upload', action: 'Open Upload' },
  { title: 'Notes', body: 'Save a text drop and share it from your vault.', route: '/text', action: 'Open Notes' },
  { title: 'Sharing', body: 'Choose who can open each drop — only you, people you add, or anyone with the link — then copy its link.', route: '/library', action: 'Open My Drops' },
  { title: 'Media previews', body: 'Open images, videos and documents directly from your drops.', route: '/library', action: 'Browse files' },
];

export default function LandingTour() {
  const [open, setOpen] = useState(false);
  const [inspect, setInspect] = useState(false);
  const reduce = useReducedMotion();
  return <section className="hidden px-8 pb-12 lg:block">
    <div className="mx-auto max-w-[1180px]">
      <button type="button" className="vb-glass-pill px-5 py-2" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Close product tour' : 'Explore the product'}
      </button>
      {open && <div className="relative isolate mt-5 space-y-8 overflow-hidden rounded-[24px] border border-current/10 p-7">
        {!reduce && <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-40 opacity-20" aria-hidden="true">
          <NeonGlyphs characters="0101·" colors={['#9182ac', '#d9cbee']} speed={0.18} mouseInteraction={false} dpr={0.75} />
        </div>}
        <h2 className="font-serif text-4xl">Explore VoidBox</h2>
        {reduce ? <div className="grid grid-cols-2 gap-4">{features.map(feature => <Feature key={feature.title} feature={feature} />)}</div>
          : <ScrollStack useWindowScroll={false} smoothScroll={false} itemDistance={18} itemStackDistance={14} className="vb-tour-stack">
            {features.map(feature => <ScrollStackItem key={feature.title}><Feature feature={feature} animate /></ScrollStackItem>)}
          </ScrollStack>}
        <button type="button" className="vb-glass-pill px-5 py-2" aria-expanded={inspect} onClick={() => setInspect(!inspect)}>
          {inspect ? 'Close vault artwork' : 'Enlarge vault artwork'}
        </button>
        {inspect && (reduce ? <img src="/og.png" alt="VoidBox artwork" /> :
          <div className="vb-tour-expand"><ScrollExpand src="/og.png" alt="VoidBox artwork" startWidth={380} startHeight={200} scrollDistance={260}
            scrollHint="Scroll to expand" startRadius={20} endRadius={12} useWindowScroll={false} /></div>)}
        {!reduce && <div className="h-24 overflow-hidden" aria-hidden="true"><WarpText text="Your files. Your space." fontSize={42}
          color="#a99abb" pointerStrength={0.18} idleDrift={0} intro={false} /></div>}
      </div>}
    </div>
  </section>;
}
function Feature({ feature, animate }: { feature: typeof features[number]; animate?: boolean }) {
  return <article className="vb-tour-card rounded-[20px] p-6">
    <h3 className="font-serif text-3xl">{feature.title}</h3>
    {animate ? <ScrollReveal enableBlur={false} baseOpacity={0.72} baseRotation={0} baseOffset={4}>{feature.body}</ScrollReveal> : <p>{feature.body}</p>}
    <Link className="mt-4 inline-block underline" to={feature.route}>{feature.action}</Link>
  </article>;
}
