import type { MouseEvent } from 'react';
import { Check } from './icons';

/** A square tick, 25 px on screen and at least 40 to tap. `over` sits on a picture: a white edge on a dark backing, so it is
 *  clear on anything. It shows when the pointer or the keyboard is on the card, and always while files are being picked. */
export default function Tick({ on, label, over, onPick, className = '' }: {
  on: boolean; label: string; over?: boolean; className?: string;
  /** Left out where the whole card is the button; the tick is then only a picture of its state. */
  onPick?: (event: MouseEvent) => void;
}) {
  const look = `vb-tick ${over ? 'vb-tick-over' : ''} ${on ? 'on' : ''} ${className}`, mark = <Check size={17} strokeWidth={2.6} />;
  if (!onPick) return <span aria-hidden="true" className={look}>{mark}</span>;
  return <button type="button" role="checkbox" aria-checked={on} aria-label={label} className={`vb-hit ${look}`}
    onClick={(event) => { event.stopPropagation(); onPick(event); }}>{mark}</button>;
}
