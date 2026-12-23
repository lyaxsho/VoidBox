/** Argon2id takes most of a second on purpose: off the main thread, so the page doesn't freeze. */
import { kdf } from './keys';
self.onmessage = async (e: MessageEvent) => {
  const { pass, salt, m, t } = e.data;
  try { const key = await kdf(pass, salt, m, t); (self as unknown as Worker).postMessage({ key }, [key.buffer]); }
  catch (err) { self.postMessage({ error: String((err as Error)?.message || err) }); }
};
