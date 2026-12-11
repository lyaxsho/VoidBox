import type { ButtonHTMLAttributes } from 'react';
import { useReducedMotion } from 'framer-motion';
import SpecularButton from './SpecularButton/SpecularButton';
import WarmTooltip, { WarmTooltipGroup } from './WarmTooltip/WarmTooltip';
import type { ReactNode } from 'react';
import HoldButton from './HoldButton/HoldButton';
import { Trash2 } from '../icons';

export function PrimaryAction({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const reducedMotion = useReducedMotion();
  if (reducedMotion) return <button {...props} className={'vb-primary ' + className}>{children}</button>;
  return <SpecularButton {...props} className={'vb-specular ' + className}
    size="lg" radius={28} tint="#ffffff" tintOpacity={0} intensity={1} idleIntensity={0.6}
    glow={0.9} proximity={110}>{children}</SpecularButton>;
}

export function TooltipScope({ children }: { children: ReactNode }) {
  return <WarmTooltipGroup delay={350} warmWindow={300} travel={220} lean={0}>{children}</WarmTooltipGroup>;
}

export function IconAction({ children, title, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const label = title ?? props['aria-label'];
  const button = <button {...props} aria-label={props['aria-label'] ?? label}>{children}</button>;
  return label && !props.disabled
    ? <WarmTooltip content={label} radius={8} gap={8} popDuration={150} popBlur={1} popScale={0.98} longPress={500} surfaceColor="#ded8ee" inkColor="#1a1721" arrow={false} showFuse={false}>{button}</WarmTooltip> : button;
}


/** Every delete in VoidBox: hold to confirm, themed to the app surface with a red fill. */
export function DeleteHold({ children = 'Hold to delete', doneLabel = 'Done', onHold, disabled, size = 'sm' }: {
  children?: ReactNode; doneLabel?: ReactNode; onHold: () => void; disabled?: boolean; size?: 'sm' | 'md';
}) {
  return <HoldButton onHold={onHold} disabled={disabled} size={size} radius={12} holdTime={900} resetAfter={1100}
    backgroundColor="var(--vb-hold-bg)" textColor="var(--vb-hold-ink)" fillColor="#b4414f" fillTextColor="#ffffff"
    icon={<Trash2 size={14} />} doneLabel={doneLabel} wave={false} glow={false}>{children}</HoldButton>;
}
