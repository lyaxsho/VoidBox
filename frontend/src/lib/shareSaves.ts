import { busy, inOrder } from './inOrder.ts';

const keyOf = (slug: string) => `share:${slug}`;

/**
 * Sharing changes to one drop, sent in the order they were made. `show` gets what the server has, once
 * nothing newer is on its way: the last answer, or after a failure a fresh look. A dialog that was closed
 * and opened again waits for changes made before.
 */
export function shareSaves<S extends object>(slug: string, read: () => Promise<S>, show: (state: S) => void) {
  const key = keyOf(slug);
  let known: S | null = null;
  const settle = (state: S) => { known = state; if (!busy(key)) show(state); };
  const look = () => inOrder(key, read).then((s) => { settle(s); return s; });
  return {
    load: look,
    /** Rejects with the change's own error, after the screen was put right. */
    async save<T extends S>(send: () => Promise<T>): Promise<T> {
      try {
        const state = await inOrder(key, send);
        settle(state);
        return state;
      } catch (e) {
        // It may or may not have arrived: ask, unless a newer change will tell.
        if (!busy(key)) await look().catch(() => { if (known && !busy(key)) show(known); });
        throw e;
      }
    },
  };
}
/** For a request that changes a drop's sharing on the side (making a link). */
export const inShareOrder = <T>(slug: string, send: () => Promise<T>) => inOrder(keyOf(slug), send);
export const sharingBusy = (slug: string) => busy(keyOf(slug));
