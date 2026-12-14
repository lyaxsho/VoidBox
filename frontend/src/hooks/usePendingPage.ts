import { useEffect, useState } from 'react';
import type { PageType } from '../types';

/**
 * Page switches render as a React transition (main.tsx: v7_startTransition), so the new page can take
 * a few hundred ms on a slow phone. The tapped tab lights up at once from this local state, and hands
 * back to the real page once the switch lands.
 */
export function usePendingPage(currentPage: PageType): [PageType, (page: PageType) => void] {
  const [pending, setPending] = useState<PageType | null>(null);
  useEffect(() => { setPending(null); }, [currentPage]);
  return [pending ?? currentPage, setPending];
}
