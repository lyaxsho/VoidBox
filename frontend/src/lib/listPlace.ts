import { useLayoutEffect, useState } from 'react';
import { onLeaveAccount } from './account';

/** Where a long list was left, so closing a file comes back to the same spot. In memory only, gone at sign-out. */
interface Place<T> { y: number; shown: number; state: T }
const places = new Map<string, Place<unknown>>();
onLeaveAccount(() => places.clear());

let address = '';
/** App reports every address after its page has rendered, so a page that mounts still reads the one before it. */
export const noteAddress = (path: string) => { address = path; };

/** `back` is the place to return to, when a file was opened from this list and has just been closed. Any other way in starts at the top. */
export function useListPlace<T>(list: string, ready: boolean) {
  const [back] = useState(() => (address.startsWith('/file/') ? places.get(list) as Place<T> | undefined : undefined));
  useLayoutEffect(() => { if (!back) window.scrollTo(0, 0); }, [back]);
  useLayoutEffect(() => { if (back && ready) window.scrollTo(0, back.y); }, [back, ready]);
  return { back, leave: (shown: number, state: T) => { places.set(list, { y: window.scrollY, shown, state }); } };
}
