// Ring of per-stem level envelopes, four lanes in STEM_ORDER (drums, bass,
// other, vocals). Import-free: compiled standalone by `npm run check:stems`,
// so the lane count is hard-coded rather than imported from stemsTiming.

const LANES = 4;

export interface EnvelopeRing {
  lanes: Float32Array[];
  /** Index the next point is written to. */
  head: number;
  count: number;
  capacity: number;
}

export function createEnvelopeRing(seconds: number, intervalMs: number): EnvelopeRing {
  const capacity = Math.round((seconds * 1000) / intervalMs);
  return {
    lanes: Array.from({ length: LANES }, () => new Float32Array(capacity)),
    head: 0,
    count: 0,
    capacity,
  };
}

/** Append points, point-major: point p of stem s is at p * 4 + s. */
export function pushEnvelope(ring: EnvelopeRing, pointMajor: Float32Array): void {
  const points = Math.floor(pointMajor.length / LANES);
  for (let p = 0; p < points; p++) {
    for (let s = 0; s < LANES; s++) ring.lanes[s][ring.head] = pointMajor[p * LANES + s];
    ring.head = (ring.head + 1) % ring.capacity;
  }
  ring.count = Math.min(ring.capacity, ring.count + points);
}

/** Age 0 is the newest point. Beyond count there is nothing recorded: 0, not
 *  a stale lap of the ring. */
export function laneValue(ring: EnvelopeRing, stem: number, age: number): number {
  if (age < 0 || age >= ring.count) return 0;
  return ring.lanes[stem][(ring.head - 1 - age + ring.capacity * 2) % ring.capacity];
}

// ── Row meters ────────────────────────────────────────────────────────────

/** Bottom of the meter scale. A linear bar buried everything under about
 *  -20 dBFS, so a quiet part read as empty while it was clearly audible. */
export const LEVEL_FLOOR_DB = -48;

/** Linear level to a 0..1 meter fill on a dB scale. `offsetDb` is the capture
 *  compensation: below full Mac volume the tap sees the music turned down,
 *  and without it every bar would sit low by the same amount. */
export function levelFraction(linear: number, offsetDb: number): number {
  if (!(linear > 0)) return 0;
  const f = 1 - (20 * Math.log10(linear) + offsetDb) / LEVEL_FLOOR_DB;
  return Math.min(1, Math.max(0, f));
}

/** Largest of the newest `points` lane values. A single point flickers with
 *  the analyser's block size; the max over a short window is steady. */
export function meterPeak(ring: EnvelopeRing, stem: number, points: number): number {
  let peak = 0;
  for (let age = 0; age < points; age++) peak = Math.max(peak, laneValue(ring, stem, age));
  return peak;
}

export const PEAK_HOLD_MS = 1000;
export const PEAK_FALL_PER_S = 0.5;

export interface PeakHold {
  value: number;
  heldMs: number;
}

/** Peak-hold marker. Pure: the caller keeps the returned object. The fall
 *  applies only to the part of `dtMs` past PEAK_HOLD_MS, so one long step and
 *  many short ones end at the same value; charging the whole step would make
 *  a stalled frame drop the marker further than the same time in frames. */
export function holdPeak(hold: PeakHold, level: number, dtMs: number): PeakHold {
  if (level >= hold.value) return { value: level, heldMs: 0 };
  const heldMs = hold.heldMs + dtMs;
  const fallMs = Math.max(0, heldMs - Math.max(PEAK_HOLD_MS, hold.heldMs));
  return { value: Math.max(level, hold.value - (fallMs / 1000) * PEAK_FALL_PER_S), heldMs };
}
