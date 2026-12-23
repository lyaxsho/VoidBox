/** Browser timers hold at most 2^31-1 ms (about 24.8 days); a longer wait fires at once. */
const MAX_WAIT = 2 ** 31 - 1;

/** Calls `fn` once when `time` (ms since 1970) arrives, however far away. Returns a function that cancels it. */
export function runAt(time: number, fn: () => void): () => void {
  let id: ReturnType<typeof setTimeout>;
  const wait = () => {
    const left = time - Date.now();
    id = left > MAX_WAIT ? setTimeout(wait, MAX_WAIT) : setTimeout(fn, Math.max(0, left));
  };
  wait();
  return () => clearTimeout(id);
}
