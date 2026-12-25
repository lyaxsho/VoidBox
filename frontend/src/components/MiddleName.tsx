import { memo } from 'react';
import { nameParts } from '../lib/fileName';

/** A name on one line, shortened in the middle. A button or link around it needs `aria-label`: the two parts read as two words. */
export default memo(function MiddleName({ name, className = '' }: { name: string; className?: string }) {
  const [start, end] = nameParts(name);
  return <span dir="auto" title={name} className={`vb-mid ${className}`}><span>{start}</span>{end && <span>{end}</span>}</span>;
});
