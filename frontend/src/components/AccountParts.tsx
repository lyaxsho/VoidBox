import type { ReactNode } from 'react';
import type { IconProps } from './icons';
import { panel } from './panel';

/** A card of the Account window, as on the Dashboard. */
export function AccountCard({ title, side, children }: { title?: string; side?: string; children: ReactNode }) {
  return (
    <section className={`${panel} vba-card`} aria-label={title}>
      {title && <div className="mb-2 flex items-center"><h3 className="text-[17px] font-medium">{title}</h3>{side && <span className="vbm-sub ml-auto !text-[13px]">{side}</span>}</div>}
      {children}
    </section>
  );
}

/** One setting: what it is on the left, what you can do on the right. */
export function AccountRow({ icon: Icon, title, text, htmlFor, children }: { icon: React.ComponentType<IconProps>; title: string; text: ReactNode; htmlFor?: string; children?: ReactNode }) {
  return (
    <div className="vba-row">
      <span className="vba-ic"><Icon size={18} /></span>
      <span className="vba-t">{htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <b>{title}</b>}<small>{text}</small></span>
      {children}
    </div>
  );
}
