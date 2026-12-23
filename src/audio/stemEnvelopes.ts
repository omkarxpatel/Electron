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
