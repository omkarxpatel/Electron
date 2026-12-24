/**
 * LRC (synced-lyrics) format parser.
 *
 *   [mm:ss]      text          (whole-second precision)
 *   [mm:ss.xx]   text          (centisecond precision)
 *   [mm:ss.xxx]  text          (millisecond precision)
 *
 * Multiple timestamps per line are legal in the spec but rare; we don't
 * bother supporting them here. Bracketed metadata lines (`[ar:...]`,
 * `[ti:...]`, `[length:...]`, etc.) are silently skipped since they don't
 * match the timestamp regex.
 *
 * Enhanced LRC puts a `<mm:ss.xx>` tag before each word:
 *
 *   [00:12.00]<00:12.00>Hold <00:12.50>the <00:12.80>light <00:13.40>
 *
 * Until v1.6.3 those tags went through as text and showed on screen. They
 * are now taken out of `text` and kept as `segments`, which time the kinetic
 * lyric line's words exactly (src/lyrics/wordTiming.ts).
 */

export interface LyricSegment {
  /** Seconds from track start that this stretch begins. */
  time: number;
  /** The text up to the next tag, whitespace as written. */
  text: string;
}

export interface LyricLine {
  /** Time in seconds from track start. */
  time: number;
  text: string;
  /** Only on a line that carries word tags. */
  segments?: LyricSegment[];
}

const TIMESTAMP_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/;
const WORD_TAG_RE = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;

function seconds(min: string, sec: string, frac: string | undefined): number {
  // Pad to 3 digits so "[1:23.5]" → 0.5, "[1:23.55]" → 0.55, "[1:23.555]" → 0.555.
  return parseInt(min, 10) * 60 + parseInt(sec, 10) + parseInt((frac ?? '0').padEnd(3, '0'), 10) / 1000;
}

/** Splits a line's text at its word tags. Text before the first tag starts
 *  with the line. */
function parseSegments(lineTime: number, raw: string): { text: string; segments?: LyricSegment[] } {
  WORD_TAG_RE.lastIndex = 0;
  if (!WORD_TAG_RE.test(raw)) return { text: raw };
  const segments: LyricSegment[] = [];
  let time = lineTime;
  let from = 0;
  WORD_TAG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = WORD_TAG_RE.exec(raw)) !== null) {
    const before = raw.slice(from, m.index);
    if (before.trim() || segments.length > 0) segments.push({ time, text: before });
    time = seconds(m[1], m[2], m[3]);
    from = m.index + m[0].length;
  }
  segments.push({ time, text: raw.slice(from) });
  const text = segments.map((s) => s.text).join('').replace(/\s+/g, ' ').trim();
  return { text, segments };
}

export function parseLrc(lrc: string): LyricLine[] {
  const result: LyricLine[] = [];
  const lines = lrc.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = TIMESTAMP_RE.exec(line);
    if (!m || m.index !== 0) continue;
    const time = seconds(m[1], m[2], m[3]);
    const { text, segments } = parseSegments(time, line.slice(m[0].length).trim());
    if (text) result.push(segments ? { time, text, segments } : { time, text });
  }
  return result.sort((a, b) => a.time - b.time);
}

/**
 * Binary-search the index of the latest line whose timestamp is ≤ elapsedSec.
 * Returns -1 if we're still before the first line.
 */
export function findCurrentLineIndex(lines: LyricLine[], elapsedSec: number): number {
  if (lines.length === 0) return -1;
  if (elapsedSec < lines[0].time) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= elapsedSec) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx;
}
