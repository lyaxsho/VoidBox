export interface Cue { start: number; end: number; text: string }

/** Far more than a film's subtitles. A larger file is something else. */
export const SUBTITLE_BYTES = 5 * 1024 * 1024;
const MAX_CUES = 20_000, CUE_CHARS = 2000;

/** WebVTT or SRT text → cues (times in seconds). Tags like <i> are stripped. */
export function parseCues(text: string): Cue[] {
  const time = (s: string) => {
    const m = /(?:(\d{1,4}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/.exec(s.slice(0, 60));
    return m ? (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000 : NaN;
  };
  const cues: Cue[] = [];
  for (const block of text.slice(0, SUBTITLE_BYTES).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->', 2);
    const start = time(a.trim());
    const end = time(b.trim());
    // Both patterns stop at the next opening mark, so a line of nothing but "<" costs nothing extra.
    const body = lines.slice(at + 1, at + 20).join('\n').slice(0, CUE_CHARS).replace(/<[^<>]+>/g, '').replace(/\{\\[^{}]*\}/g, '').trim();
    if (Number.isFinite(start) && Number.isFinite(end) && body && cues.push({ start, end, text: body }) >= MAX_CUES) break;
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** An answer's text, or null when it is longer than `max` bytes. */
export async function shortText(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get('content-length')) > max) { void res.body?.cancel(); return null; }
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let out = '', n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + decoder.decode();
    if ((n += value.length) > max) { void reader.cancel(); return null; }
    out += decoder.decode(value, { stream: true });
  }
}
