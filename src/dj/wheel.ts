// The Camelot wheel's pure half: where a key sits, the way round to another,
// and how loud the pulse is. Import-free (type imports aside) so
// check:enhancer can compile and run it under plain node; the drawing and
// anything that needs the scorer's steps lives in DjKeyWheel.tsx.

import type { HarmonicRelation } from '../audio/mixCompatibility';

export interface WheelPos {
  /** 1..12 */
  num: number;
  letter: 'A' | 'B';
}

/** The rung count the list's ladder lights for each relation, and so the
 *  strength a dot is drawn at. One table, read by the row and the wheel, so
 *  a dot cannot say "close" while its row says "clash".
 *
 *  Four rungs for keys that sit on top of each other, one for a clash, none
 *  when nothing was measured. It is the same judgement as the ordering,
 *  shown per row — a list that is merely sorted says a track is better than
 *  the one below it, never why, and "why" is the whole job of the DJ view. */
export const RELATION_RUNGS: Record<HarmonicRelation, number> = {
  same: 4,
  relative: 4,
  neighbour: 3,
  near: 2,
  clash: 1,
  unknown: 0,
};

/**
 * Accent alpha for a relation: more rungs, more opaque. A clash is dimmed
 * further than its single rung alone would be, as the list dims its ladder,
 * because it is the last suggestion anyone should reach for, not an error.
 */
export function relationAlpha(relation: HarmonicRelation): number {
  const rungs = RELATION_RUNGS[relation];
  const alpha = 0.3 + rungs * 0.17;
  return relation === 'clash' ? alpha * 0.6 : alpha;
}

const CAMELOT = /^(1[0-2]|[1-9])([AB])$/;

/** `camelotFor`'s own format only: no leading zero, upper-case letter. */
export function parseCamelot(c: string): WheelPos | null {
  if (typeof c !== 'string') return null;
  const m = CAMELOT.exec(c);
  return m ? { num: Number(m[1]), letter: m[2] as 'A' | 'B' } : null;
}

/** Canvas angle, y down, so clockwise is increasing. 12 is at the top. The
 *  `n % 12` is what lets 12 land on exactly -PI/2 rather than a float away. */
export function wheelAngleRad(num: number): number {
  return (num % 12) * (Math.PI / 6) - Math.PI / 2;
}

const wrap12 = (n: number): number => ((((n - 1) % 12) + 12) % 12) + 1;

/**
 * The shortest way round the numbers, `from` and `to` both included, then
 * the letter change last. A tie (six apart) goes clockwise. The same key is
 * that key alone. The walk stays on `from`'s ring and only the last step
 * crosses, so a relative-key pick draws as one short hop across rings.
 */
export function wheelPath(from: WheelPos, to: WheelPos): WheelPos[] {
  const out: WheelPos[] = [{ num: from.num, letter: from.letter }];
  const cw = (((to.num - from.num) % 12) + 12) % 12;
  const steps = cw <= 6 ? cw : 12 - cw;
  const dir = cw <= 6 ? 1 : -1;
  for (let i = 1; i <= steps; i++) out.push({ num: wrap12(from.num + dir * i), letter: from.letter });
  if (from.letter !== to.letter) out.push({ num: to.num, letter: to.letter });
  return out;
}

/** How many of the newest envelope points count as "now". */
const PULSE_TAIL_POINTS = 5;

/**
 * 0..1: the newest onset energy against the loudest in the buffer.
 *
 * The envelope is unnormalised half-wave-rectified log-energy flux, so a raw
 * value means nothing on its own; against its own maximum it reads the same
 * on a quiet verse and a loud chorus. `null` for no pulse: the envelope is
 * not filled yet (it is null for its first ~14 s and after every reset) or
 * the buffer is silent, and a wheel that pulsed on nothing would be a clock.
 */
export function wheelPulseLevel(envelope: Float64Array | null): number | null {
  if (!envelope || envelope.length === 0) return null;
  let max = 0;
  for (let i = 0; i < envelope.length; i++) if (envelope[i] > max) max = envelope[i];
  if (!(max > 0)) return null;
  let tail = 0;
  for (let i = Math.max(0, envelope.length - PULSE_TAIL_POINTS); i < envelope.length; i++) {
    if (envelope[i] > tail) tail = envelope[i];
  }
  return tail / max;
}
