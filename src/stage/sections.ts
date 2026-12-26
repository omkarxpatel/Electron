// Guesses which part of the song is playing from its energy alone.
// Import-free (bar `import type`) so check:stage can run it under plain node.
import type { Features, SectionId } from './types';

// ── Constants ─────────
/** The two moving-average windows over level, bass and hats. */
export const SHORT_S = 2;
export const LONG_S = 16;
export const INTRO_BARS = 8;
export const MIN_DWELL_BARS = 4;
/** A drop needs short energy above this multiple of the long average. */
export const DROP_RATIO = 1.15;
const BEATS_PER_BAR = 4;
/** A kick this strong counts as present. Quieter ones are leakage from the bass. */
const KICK_ON = 0.4;
/** "No kick for 2 bars" is what makes a break. */
const NO_KICK_BARS = 2;
/**
 * Short energy must climb by this much per bar to read as a build. A steady
 * groove jitters by well under 0.01 per bar once smoothed over 2 s.
 */
const BUILD_RISE_PER_BAR = 0.015;
/** Hats must sit this far above their own long average for a build. */
const BUILD_HATS_LIFT = 0.05;
/** Bass counts as down for a build below this share of its long average, or below this absolute level. */
const BUILD_BASS_SHARE = 0.8;
const BUILD_BASS_MAX = 0.4;
/**
 * A drop that has started stays one while energy holds above this share of the
 * long average. Without a lower exit than entry the long average catching up
 * with a steady drop (after about 16 s) would end it at the entry ratio.
 */
const DROP_HOLD_RATIO = 0.9;
/**
 * A build or break that hands over to groove keeps the drop test armed, and
 * dwell-exempt, for this many bars. A hard-cut drop is judged at bar lines
 * against a 2 s average, so one that lands shortly before a bar line is judged
 * before its energy has risen; with the first such line already spent on
 * "kick is back, so groove", and groove never entering drop, the whole drop
 * played as groove. The spec's drop comes after a build or break, however it
 * is cut in.
 */
const DROP_ARM_BARS = 2;

// ── State ─────────
export interface SectionState {
  started: boolean;
  lastT: number;
  shortLevel: number;
  longLevel: number;
  shortBass: number;
  longBass: number;
  shortHats: number;
  longHats: number;
  lastKickBeat: number;
  /** Short level at the previous bar line, to tell rising from steady. */
  prevShortLevel: number;
  firstBar: number;
  lastBar: number;
  section: SectionId;
  startBar: number;
  drops: number;
  /** Last bar (exclusive) on which a groove that followed a build or break may still become a drop. */
  dropArmedUntilBar: number;
  /** Returned by every step; reused so a 60 fps loop allocates nothing. */
  out: { section: SectionId; startBeat: number; dropIndex: number };
}

export function createSectionState(): SectionState {
  return {
    started: false, lastT: 0,
    shortLevel: 0, longLevel: 0, shortBass: 0, longBass: 0, shortHats: 0, longHats: 0,
    lastKickBeat: -Infinity, prevShortLevel: 0,
    firstBar: 0, lastBar: 0, section: 'intro', startBar: 0, drops: 0, dropArmedUntilBar: -Infinity,
    out: { section: 'intro', startBeat: 0, dropIndex: 0 },
  };
}

export function resetSections(s: SectionState): void {
  Object.assign(s, createSectionState());
}

// ── Step ─────────
function ema(avg: number, x: number, dtS: number, windowS: number): number {
  return avg + (x - avg) * (1 - Math.exp(-dtS / windowS));
}

/**
 * Advance one frame. The section can only change when the beat crosses a bar
 * line, so a light show never re-cues mid-bar on a noisy frame.
 */
export function stepSections(
  s: SectionState,
  tS: number,
  beat: number,
  f: Features,
): { section: SectionId; startBeat: number; dropIndex: number } {
  const bar = Math.floor(beat / BEATS_PER_BAR);
  // A beat that jumps back (a new track) starts the guess over: dwell and
  // intro arithmetic against a bar index from the old track would be negative.
  if (s.started && bar < s.lastBar) resetSections(s);

  if (!s.started) {
    s.started = true;
    s.lastT = tS;
    s.shortLevel = s.longLevel = f.level;
    s.shortBass = s.longBass = f.bass;
    s.shortHats = s.longHats = f.hats;
    s.prevShortLevel = f.level;
    s.firstBar = s.lastBar = s.startBar = bar;
  } else {
    const dt = Math.max(0, tS - s.lastT);
    s.lastT = tS;
    s.shortLevel = ema(s.shortLevel, f.level, dt, SHORT_S);
    s.longLevel = ema(s.longLevel, f.level, dt, LONG_S);
    s.shortBass = ema(s.shortBass, f.bass, dt, SHORT_S);
    s.longBass = ema(s.longBass, f.bass, dt, LONG_S);
    s.shortHats = ema(s.shortHats, f.hats, dt, SHORT_S);
    s.longHats = ema(s.longHats, f.hats, dt, LONG_S);
  }
  if (f.kick >= KICK_ON) s.lastKickBeat = beat;

  if (bar !== s.lastBar) {
    s.lastBar = bar;
    evaluate(s, beat, bar);
    s.prevShortLevel = s.shortLevel;
  }

  s.out.section = s.section;
  s.out.startBeat = s.startBar * BEATS_PER_BAR;
  s.out.dropIndex = Math.max(0, s.drops - 1);
  return s.out;
}

function evaluate(s: SectionState, beat: number, bar: number): void {
  if (s.section === 'intro') {
    if (bar - s.firstBar < INTRO_BARS) return;
    enter(s, 'groove', bar);
  }
  const noKick = beat - s.lastKickBeat >= NO_KICK_BARS * BEATS_PER_BAR;
  const kickBack = !noKick;
  const dwell = bar - s.startBar;
  const cur = s.section;

  // A drop arriving from a build or break is exempt from the minimum dwell:
  // that is the whole point of a drop, it lands the bar the energy does.
  if (
    (cur === 'build' || cur === 'break' || (cur === 'groove' && bar < s.dropArmedUntilBar)) && kickBack &&
    s.shortLevel > DROP_RATIO * s.longLevel && s.shortBass > DROP_RATIO * s.longBass
  ) {
    enter(s, 'drop', bar);
    return;
  }
  if (dwell < MIN_DWELL_BARS) return;

  let next: SectionId;
  if (cur === 'drop' && kickBack && s.shortLevel > DROP_HOLD_RATIO * s.longLevel) next = 'drop';
  else if (noKick && s.shortLevel < s.longLevel) next = 'break';
  else if (
    kickBack &&
    s.shortLevel > s.prevShortLevel + BUILD_RISE_PER_BAR &&
    s.shortHats > s.longHats + BUILD_HATS_LIFT &&
    (s.shortBass < BUILD_BASS_SHARE * s.longBass || s.shortBass < BUILD_BASS_MAX)
  ) next = 'build';
  else next = 'groove';
  if (next !== cur) enter(s, next, bar);
}

function enter(s: SectionState, next: SectionId, bar: number): void {
  s.dropArmedUntilBar = next === 'groove' && (s.section === 'build' || s.section === 'break') ? bar + DROP_ARM_BARS : -Infinity;
  s.section = next;
  s.startBar = bar;
  if (next === 'drop') s.drops++;
}
