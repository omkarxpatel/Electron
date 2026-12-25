// A phase-locked loop on kick onsets, run in the Stage window. The tempo comes
// from outside (the calibrated estimator); the kicks only place the beats.
// Import-free so check:stage can run it under plain node.

// ── Constants ─────────
export const DEFAULT_BPM = 120;
const ONSET_LEVEL = 0.5;
/** Onsets closer than this are one kick: a kick's tail rings across frames. */
const REFRACTORY_BEATS = 0.6;
const WINDOW_BEATS = 0.25;
const GAIN = 0.15;
const LOCK_SPAN_BEATS = 8;
const LOCK_MATCHES = 4;
/** How far two stray onsets' spacing may sit from a whole number of beats and still agree. */
const AGREE_BEATS = 0.15;
/** A stray this old is forgotten: two onsets 9 beats apart are not one pattern, just two accidents. */
const STRAY_EXPIRY_BEATS = 4;

// ── State ─────────
export interface BeatClockState {
  beat: number;
  bpm: number;
  tS: number | null;
  prevKick: number;
  lastOnsetBeat: number;
  /** Phase correction not yet applied. Negative ones are paid off by slowing. */
  pending: number;
  /** Beat positions of onsets that landed in the window, within the lock span. */
  matched: number[];
  /** Beat of the last off-grid onset heard while unlocked, awaiting a second that agrees. */
  stray: number | null;
}

export function createBeatClock(): BeatClockState {
  return { beat: 0, bpm: DEFAULT_BPM, tS: null, prevKick: 0, lastOnsetBeat: -Infinity, pending: 0, matched: [], stray: null };
}

/** Drop matches older than the lock span, in place (this runs every frame), and count the rest. */
function pruneMatched(s: BeatClockState): number {
  let n = 0;
  for (let i = 0; i < s.matched.length; i++) {
    if (s.matched[i] > s.beat - LOCK_SPAN_BEATS) s.matched[n++] = s.matched[i];
  }
  s.matched.length = n;
  return n;
}

// ── Step ─────────
/**
 * `bpm` null keeps the last tempo (120 until one arrives): the estimator
 * drops out between tracks and the clock should freewheel, not jump.
 */
export function stepBeatClock(
  s: BeatClockState,
  tS: number,
  kick: number,
  bpm: number | null,
): { beat: number; bpm: number; locked: boolean; onset: boolean } {
  if (bpm !== null && bpm > 0) s.bpm = bpm;
  const dt = s.tS === null ? 0 : Math.max(0, tS - s.tS);
  s.tS = tS;

  const advance = dt * s.bpm / 60;
  let step = advance;
  if (s.pending < 0) {
    // A negative correction slows the clock instead of reversing it, so the
    // beat count (which bar counting hangs off) can only ever go up.
    const take = Math.max(s.pending, -advance);
    step += take;
    s.pending -= take;
  } else {
    step += s.pending;
    s.pending = 0;
  }
  const at = s.beat + step;

  const onset = kick >= ONSET_LEVEL && s.prevKick < ONSET_LEVEL && at - s.lastOnsetBeat >= REFRACTORY_BEATS;
  s.prevKick = kick;
  s.beat = at;

  if (onset) {
    s.lastOnsetBeat = at;
    const err = Math.round(at) - at;
    const locked = pruneMatched(s) >= LOCK_MATCHES;
    if (s.stray !== null && at - s.stray > STRAY_EXPIRY_BEATS) s.stray = null;
    if (Math.abs(err) <= WINDOW_BEATS) {
      s.pending += GAIN * err;
      s.matched.push(at);
      s.stray = null;
    } else if (locked) {
      // An off-beat kick against a grid that has proved itself: ignore it.
      s.stray = null;
    } else if (s.stray !== null && Math.abs(at - s.stray - Math.round(at - s.stray)) <= AGREE_BEATS && at - s.stray >= 0.5) {
      // Acquiring, and two off-grid onsets a whole number of beats apart
      // agree with each other, not with this clock: the grid is wrong.
      // One stray never moves it, or syncopation would yank it forever.
      s.pending += err;
      s.stray = null;
    } else {
      s.stray = at;
    }
  }

  const locked = pruneMatched(s) >= LOCK_MATCHES;
  return { beat: s.beat, bpm: s.bpm, locked, onset };
}
