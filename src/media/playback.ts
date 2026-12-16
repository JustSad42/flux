/** Per-file mpv options. Track languages from metadata must stay inside a single option. */
export function loadOptions(start: number, prefs?: { a?: string; s?: string }) {
  const language = /^[a-z]{2,3}(-[a-z]+)?$/i;
  const options = ['start=' + start, 'ab-loop-a=no', 'ab-loop-b=no'];
  if (prefs?.a && language.test(prefs.a)) options.push('alang=' + prefs.a);
  if (prefs?.s === 'no') options.push('sid=no');
  else if (prefs?.s && language.test(prefs.s)) options.push('slang=' + prefs.s);
  return options.join(',');
}

/** Keep the preview close to the pointer while frames arrive out of order. */
export function nearestThumb(thumbs: readonly string[], count: number, fraction: number) {
  if (!count) return;
  const index = Math.min(count - 1, Math.max(0, Math.floor(fraction * count)));
  const radius = Math.max(2, Math.round(count * 0.04));
  for (let offset = 0; offset <= radius; offset++) {
    const frame = thumbs[index - offset] ?? thumbs[index + offset];
    if (frame) return frame;
  }
}

/** The completion event owns 100%, even when the CLI reports it before saving. */
export function whisperProgress(line: string, duration: number): number | null {
  const percent = /progress\s*=\s*(\d+)\s*%/.exec(line);
  if (percent) return Math.min(99, Number(percent[1]));
  const end = /-->\s*(?:(\d+):)?(\d+):(\d+)[.,]\d+/.exec(line);
  if (!end || duration <= 0) return null;
  const seconds = Number(end[1] ?? 0) * 3600 + Number(end[2]) * 60 + Number(end[3]);
  return Math.min(99, Math.round((seconds / duration) * 100));
}

export function clipRange(a: number | null, b: number | null) {
  if (a == null || b == null) return null;
  return { start: Math.min(a, b), end: Math.max(a, b) };
}
