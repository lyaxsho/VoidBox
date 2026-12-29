/**
 * Small files spend most of their time waiting for answers, not sending, so several go at once. A large one
 * fills the line by itself and goes alone, as every file did before.
 */
export const TOGETHER = { files: 12, bytes: 16 * 1024 * 1024 };

type Picked = Pick<File, 'name' | 'size' | 'lastModified'>;
/** Upload sessions are remembered by these three (resumableUpload.ts): twins would write into one session. */
const twins = (a: Picked, b: Picked) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** Whether `next` may start while `running` are on their way. `alone`: one of them needs the line, or the person's attention, for itself. */
export function goesAlong(next: Picked, running: Picked[], alone = false): boolean {
  if (!running.length) return true;
  return !alone && running.length < TOGETHER.files && running.reduce((n, f) => n + f.size, next.size) <= TOGETHER.bytes && !running.some((f) => twins(f, next));
}
