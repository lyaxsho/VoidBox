import { readZipDirectory, type ZipEntry } from './zipList.ts';

/** Word and Excel files are ZIPs, and the readers unpack all of it into memory. */
export const OFFICE_MAX = 150 * 1024 * 1024;
const OFFICE_PARTS = 5000;

/** Whether everything in this ZIP unpacks to at most `max` bytes. What its list claims is checked by unpacking, not kept. */
export async function unpacksTo(data: ArrayBuffer, max = OFFICE_MAX): Promise<boolean> {
  const list = readZipDirectory(data);
  if (list.length > OFFICE_PARTS || total(list) > max) return false;
  if (typeof DecompressionStream === 'undefined') return true; // an old browser: the list has to do
  const view = new DataView(data);
  let left = max;
  for (const e of list) {
    if (e.method !== 8) { left -= e.compressed; continue; }
    const at = e.offset! + 30 + view.getUint16(e.offset! + 26, true) + view.getUint16(e.offset! + 28, true);
    const reader = new Blob([new Uint8Array(data, at, e.compressed)]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((left -= value.length) < 0) { void reader.cancel().catch(() => {}); return false; }
    }
  }
  return left >= 0;
}
const total = (list: ZipEntry[]) => list.reduce((n, e) => n + e.size, 0);
