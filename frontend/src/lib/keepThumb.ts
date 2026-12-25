import type { FileItem } from '../types';
import { onLeaveAccount, sameAccount } from './account';
import { authHeader, BASE_URL, smallPicture } from './api';
import { entries, isEncrypted } from './vault';

/** Files without a stored picture (from before those were made, or from Telegram) are drawn from the whole file. The first
 *  drawing is kept with the file, so next time only the small picture is loaded. One at a time, once per visit. */
const PAUSE_MS = 1000;
const asked = new Set<string>();
onLeaveAccount(() => asked.clear());
let queue: Promise<unknown> = Promise.resolve();

export function keepThumb(file: FileItem, drawn: string) {
  const slug = file.slug || file.id;
  if (file.thumbnail || file.shared_with_me || isEncrypted(file) || entries.has(slug) || asked.has(slug) || !/^(blob|data):/.test(drawn)) return;
  asked.add(slug);
  const same = sameAccount();
  queue = queue.then(async () => {
    if (!same()) return;
    const thumbnail = await smallPicture(drawn, !!file.mimetype?.startsWith('video/'));
    if (!thumbnail || !same()) return;
    await fetch(`${BASE_URL}/mydrops/${encodeURIComponent(slug)}/thumb`, { method: 'PUT', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ thumbnail }) });
    await new Promise((next) => setTimeout(next, PAUSE_MS));
  }).catch(() => { /* drawn again next time */ });
}
