/** Picking the frame that stands for a video. Many open on black, or fade in from it. */

/** How bright a picture is, 0 to 255, from its RGBA pixels. */
export function brightness(pixels: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) sum += pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
  return pixels.length ? sum / (pixels.length / 4) : 0;
}
/** Below this a frame says nothing at the size of a tile. */
export const DARK = 24;

/** Where to look, in seconds: near the start first, then further in while the frame is dark. */
export function frameTimes(duration: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0.2) return [0];
  const times = [Math.min(1, duration * 0.1), duration * 0.1, duration * 0.25, duration * 0.5];
  return times.filter((t, i) => i === 0 || t > times[i - 1] + 0.1);
}
