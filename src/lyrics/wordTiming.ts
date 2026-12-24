/**
 * Word timing for the kinetic lyric line.
 *
 * Import-free: `npm run check:enhancer` compiles it standalone and runs it
 * under plain node, which cannot resolve an extensionless relative import.
 *
 * lrclib times lyrics by the LINE. Nothing it returns says when a word inside
 * a line is sung, so the words are timed from the best of three sources:
 *
 *   1. Word tags in the LRC itself (the "enhanced" extension, `<mm:ss.xx>`
 *      before each word). Exact, and rare. parseLrc keeps them as segments.
 *   2. The isolated vocals, while the Stems screen is open. A vocal onset
 *      pulls the next word onto it, or holds back the words after one the
 *      guess lit too early (onVocalOnset).
 *   3. A guess: the line's syllables spread over most of the gap to the next
 *      line (guessWordStarts). Always available, and wrong whenever a word is
 *      held. That is why the line lights word by word with a soft fade rather
 *      than a hard cut, which would be visibly early or late.
 */

// ── Words ────────────────────────────────────────────────────────────────

export interface LyricWord {
  text: string;
  /** Whether a space follows it in the line. CJK characters are split one
   *  per word and have none. */
  spaceAfter: boolean;
  syllables: number;
}

/** Chinese and Japanese are written without spaces, so a whole line would be
 *  one "word". Each character is close to one sung syllable, so each becomes
 *  its own word. */
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;
const HANGUL_RE = /[\uac00-\ud7af]/g;
const VOWEL_GROUP_RE = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]+/g;

/** Rough syllable count. English vowel groups, less a silent final e, with
 *  Hangul counted by block. Never below 1: every word takes some time. */
export function countSyllables(word: string): number {
  const hangul = word.match(HANGUL_RE);
  if (hangul) return hangul.length;
  const w = word.toLowerCase().replace(/[^a-zà-ÿœæ]/g, '');
  if (!w) return 1;
  let n = (w.match(VOWEL_GROUP_RE) ?? []).length;
  // "time", "love", but not "little", "be" or "the": a final e after a
  // consonant is usually silent, except in -le.
  if (n > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w)) n--;
  return Math.max(1, n);
}

export function splitWords(text: string): LyricWord[] {
  const out: LyricWord[] = [];
  const re = /(\S+)(\s*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const token = m[1];
    const spaced = m[2].length > 0;
    if (CJK_RE.test(token)) {
      const chars = Array.from(token);
      chars.forEach((ch, i) =>
        out.push({ text: ch, spaceAfter: spaced && i === chars.length - 1, syllables: 1 }),
      );
    } else {
      out.push({ text: token, spaceAfter: spaced, syllables: countSyllables(token) });
    }
  }
  if (out.length > 0) out[out.length - 1].spaceAfter = false;
  return out;
}

// ── The guess ────────────────────────────────────────────────────────────

/** Share of the gap to the next line the words are spread over. An LRC stamp
 *  marks where a line starts, so the gap also holds the breath before the
 *  next one. */
export const LINE_FILL = 0.85;
/** The slowest the guess ever sings, per syllable. Without it, a line
 *  followed by a long instrumental break crawls its words across the whole
 *  break. */
export const MAX_SYLLABLE_S = 0.5;
/** The last line has no next stamp to measure against: a typical pace. */
export const LAST_LINE_SYLLABLE_S = 0.3;

export interface TimedLine {
  words: LyricWord[];
  /** Seconds into the track, one per word, never decreasing. */
  starts: number[];
  /** When the last word is over. */
  end: number;
}

function spread(
  words: readonly LyricWord[],
  from: number,
  to: number,
  starts: number[],
): void {
  const total = words.reduce((s, w) => s + w.syllables, 0);
  let before = 0;
  for (const w of words) {
    starts.push(from + ((to - from) * before) / total);
    before += w.syllables;
  }
}

function spanFor(syllables: number, from: number, nextLineStart: number | null): number {
  if (nextLineStart === null) return syllables * LAST_LINE_SYLLABLE_S;
  const gap = Math.max(0, nextLineStart - from);
  return Math.min(gap * LINE_FILL, syllables * MAX_SYLLABLE_S);
}

export function guessWordStarts(
  words: readonly LyricWord[],
  lineStart: number,
  nextLineStart: number | null,
): { starts: number[]; end: number } {
  const syllables = words.reduce((s, w) => s + w.syllables, 0);
  const end = lineStart + spanFor(syllables, lineStart, nextLineStart);
  const starts: number[] = [];
  if (words.length > 0) spread(words, lineStart, end, starts);
  return { starts, end };
}

/** A word-tagged stretch of a line: the tag's time and the text up to the
 *  next tag. Structurally the same as parseLrc's segments. */
export interface TimedSegment {
  time: number;
  text: string;
}

/**
 * Times one line. Word tags win where the LRC has them; each tagged stretch
 * spreads its own words between its tag and the next, so a tag on every word
 * gives exact starts and a tag per phrase still beats a guess.
 */
export function timeLine(
  line: { time: number; text: string; segments?: readonly TimedSegment[] },
  nextLineStart: number | null,
): TimedLine {
  const segs = line.segments;
  if (!segs || segs.length === 0) {
    const words = splitWords(line.text);
    return { words, ...guessWordStarts(words, line.time, nextLineStart) };
  }
  const words: LyricWord[] = [];
  const starts: number[] = [];
  let end = line.time;
  for (let j = 0; j < segs.length; j++) {
    const segWords = splitWords(segs[j].text);
    // A tag with nothing after it marks where the word before it ends.
    if (segWords.length === 0) continue;
    // Tags out of order would run the starts backwards, and everything that
    // reads them assumes they never do.
    const from = Math.max(segs[j].time, starts.length > 0 ? starts[starts.length - 1] : -Infinity);
    const syllables = segWords.reduce((s, w) => s + w.syllables, 0);
    const to = j + 1 < segs.length ? segs[j + 1].time : from + spanFor(syllables, from, nextLineStart);
    // The space between two segments lives at the end of the first or the
    // start of the second, depending on who wrote the file.
    const spacedAfter = /\s$/.test(segs[j].text) || (j + 1 < segs.length && /^\s/.test(segs[j + 1].text));
    segWords[segWords.length - 1].spaceAfter = spacedAfter;
    spread(segWords, from, Math.max(from, to), starts);
    words.push(...segWords);
    end = Math.max(end, to);
  }
  if (words.length > 0) words[words.length - 1].spaceAfter = false;
  return { words, starts, end };
}

// ── Drawing ──────────────────────────────────────────────────────────────

/** How long a word takes to light, at most. Shorter words light in their own
 *  duration, so a fast run never trails. */
export const WORD_FADE_S = 0.22;
const MIN_WORD_S = 0.08;

/** 0 before the word starts, 1 once it has lit. */
export function wordFill(starts: readonly number[], end: number, i: number, t: number): number {
  const next = i + 1 < starts.length ? starts[i + 1] : end;
  const fade = Math.min(WORD_FADE_S, Math.max(MIN_WORD_S, next - starts[i]));
  return Math.min(1, Math.max(0, (t - starts[i]) / fade));
}

/** The landing word's pop: 1 at its start, gone within about half a second. */
export const POP_DECAY_PER_S = 7;

export function wordPop(start: number, t: number): number {
  return t < start ? 0 : Math.exp(-(t - start) * POP_DECAY_PER_S);
}

// ── The vocals (Stems open) ──────────────────────────────────────────────

/** Below this, the vocal stem is bleed, breath or reverb tail, not a word. */
export const VOCAL_FLOOR_DB = -40;
/** How far the vocal must jump over its recent quietest to count as a new
 *  word or syllable starting. */
export const VOCAL_RISE_DB = 9;
/** The stretch of history the rise is measured against. */
export const VOCAL_LOOKBACK_S = 0.15;

function toDb(linear: number): number {
  return 20 * Math.log10(Math.max(linear, 1e-6));
}
/** The most of the newest envelope looked at in one call. The caller hands
 *  over only the points that arrived since the last call; this caps a burst
 *  after a stalled frame. */
export const VOCAL_SCAN_S = 0.06;

/**
 * Finds a vocal onset among the newest `fresh` points of a level envelope.
 * `level(age)` is the linear peak of the point `age` steps back, newest at 0.
 * `offsetDb` is added to every level before it is compared with the floor:
 * the Stems player is fed ahead of the capture compensation, so its levels
 * drop with the Mac's volume slider and a fixed floor would go deaf at normal
 * listening levels (32 dB down at 50%).
 *
 * Returns the age of the first point that crosses the threshold, or -1. Only
 * a crossing counts, and only among fresh points, so one rise is reported
 * once even though it stays in view for several batches.
 */
export function findVocalOnset(
  level: (age: number) => number,
  intervalMs: number,
  fresh: number,
  offsetDb = 0,
): number {
  const scan = Math.min(Math.max(0, fresh), Math.max(1, Math.round((VOCAL_SCAN_S * 1000) / intervalMs)));
  if (scan === 0) return -1;
  const lookback = Math.max(1, Math.round((VOCAL_LOOKBACK_S * 1000) / intervalMs));
  const db = (age: number) => toDb(level(age)) + offsetDb;
  let base = Infinity;
  for (let a = scan; a < scan + lookback; a++) base = Math.min(base, db(a));
  const threshold = Math.max(VOCAL_FLOOR_DB, base + VOCAL_RISE_DB);
  for (let a = scan - 1; a >= 0; a--) {
    if (db(a) >= threshold && db(a + 1) < threshold) return a;
  }
  return -1;
}

/** An onset this long after a word the guess lit still belongs to it: the
 *  guess was early. */
export const ONSET_LATE_S = 0.35;
/** An onset may pull the next word this far ahead of its guess. */
export const ONSET_EARLY_S = 0.6;
/** A word the singer has started holds the line for this share of its
 *  guessed length, so a long word's second syllable is not taken for the
 *  next word. */
export const SYLLABLE_HOLD = 0.6;
/** Two onsets closer than this are one. */
export const ONSET_REFRACTORY_S = 0.12;

export interface WordClock {
  starts: number[];
  end: number;
  /** The starts as first timed, for the syllable hold's length. */
  timed: number[];
  /** When an onset placed each word, or null. The hold is measured from
   *  here, not from `starts`: a word the guess lit early keeps its early
   *  start on screen but was heard later, and measuring from the early start
   *  shortens the hold by exactly that much. */
  heard: (number | null)[];
}

export function startClock(starts: readonly number[], end: number): WordClock {
  return { starts: [...starts], end, timed: [...starts], heard: starts.map(() => null) };
}

function shiftFrom(c: WordClock, from: number, delta: number): number[] {
  return c.starts.map((s, i) => (i < from ? s : Math.min(c.end, s + delta)));
}

/** Moves the clock onto a vocal onset heard at `t`. Returns the same clock
 *  when the onset matches no word. */
export function onVocalOnset(c: WordClock, t: number): WordClock {
  const n = c.starts.length;
  let lit = 0;
  while (lit < n && c.starts[lit] <= t) lit++;
  const prev = lit - 1;

  // The guess lit this word before the singer got to it. Keep it lit, and
  // hold back everything after it by the same amount.
  if (prev >= 0 && c.heard[prev] === null && t - c.starts[prev] <= ONSET_LATE_S) {
    const heard = [...c.heard];
    heard[prev] = t;
    return { ...c, starts: shiftFrom(c, lit, t - c.starts[prev]), heard };
  }

  if (lit >= n || c.starts[lit] - t > ONSET_EARLY_S) return c;
  const heardPrev = prev >= 0 ? c.heard[prev] : null;
  if (heardPrev !== null && heardPrev !== undefined) {
    const length = c.timed[lit] - c.timed[prev];
    if (t - heardPrev < SYLLABLE_HOLD * length) return c;
  }
  const heard = [...c.heard];
  heard[lit] = t;
  return { ...c, starts: shiftFrom(c, lit, t - c.starts[lit]), heard };
}
