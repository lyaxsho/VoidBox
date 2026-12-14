import { useMemo, useRef } from 'react';

type Actions = Record<string, (...args: any[]) => any>;

/**
 * Wraps a set of callbacks in functions whose identity never changes but that always call the latest
 * version. Lets memoized rows (React.memo) take handlers without re-rendering on every parent render.
 * The set of keys must stay the same between renders.
 */
export function useStableActions<T extends Actions>(impl: T): T {
  const latest = useRef(impl);
  latest.current = impl;
  return useMemo(() => {
    const stable = {} as Actions;
    for (const key of Object.keys(latest.current)) stable[key] = (...args: unknown[]) => latest.current[key](...args);
    return stable as T;
  }, []);
}
