// The stereo stage's maths: per-bin analyser dB to per-band level, pan and
// spread, then per-part summaries. Import-free: compiled standalone by
// `npm run check:stems` part A and run under plain node.

export const STAGE_FFT_SIZE = 4096;
export const STAGE_SMOOTHING = 0.7;
export const STAGE_LO_HZ = 30;
export const STAGE_HI_HZ = 16000;
export const STAGE_BANDS_PER_OCTAVE = 12;

// A quieter side this far below the louder counts as a point source.
const POINT_SOURCE_RATIO = 1e-6;

// ── Bands ─────────────────────────────────────────────────────────────────

/** Bin edges e[0..n]; band b is bins [e[b], e[b+1]). Log spacing alone puts
 *  several bands inside one bin at the bottom (30 Hz is under 3 bins wide per
 *  octave step), and an empty band would read as silence next to a loud
 *  neighbour, so an edge that rounds onto the previous one moves up a bin. */
export function stageBandEdges(sampleRate: number, fftSize: number, loHz: number, hiHz: number, perOctave: number): Int32Array {
  const binsPerHz = fftSize / sampleRate;
  const half = fftSize / 2;
  const count = Math.ceil(perOctave * Math.log2(hiHz / loHz));
  const edges: number[] = [Math.max(1, Math.round(loHz * binsPerHz))];
  for (let k = 1; k <= count; k++) {
    const hz = Math.min(hiHz, loHz * 2 ** (k / perOctave));
    const edge = Math.max(edges[edges.length - 1] + 1, Math.round(hz * binsPerHz));
    if (edge > half) break;
    edges.push(edge);
  }
  return Int32Array.from(edges);
}

/** Where a band edge sits in Hz. Bin k is centred on k·Δf and covers half a
 *  bin either side, so a band that starts at bin k starts at (k − 0.5)·Δf.
 *  Taken as k·Δf, every band was drawn half a bin high: 0.16 octave at 50 Hz
 *  and 0.08 at 100 Hz, which put a 100 Hz bass above the 100 Hz line. */
export function stageBandEdgeHz(edge: number, sampleRate: number, fftSize: number): number {
  return (edge - 0.5) * (sampleRate / fftSize);
}

/** Geometric centre of each band's frequency span. */
export function stageBandCentresHz(edges: Int32Array, sampleRate: number, fftSize: number): Float32Array {
  const out = new Float32Array(Math.max(0, edges.length - 1));
  for (let b = 0; b < out.length; b++) {
    out[b] = Math.sqrt(stageBandEdgeHz(edges[b], sampleRate, fftSize) * stageBandEdgeHz(edges[b + 1], sampleRate, fftSize));
  }
  return out;
}

// ── Measurement ───────────────────────────────────────────────────────────

export interface StageBands {
  power: Float32Array;
  pan: Float32Array;
  spread: Float32Array;
}

export function createStageBands(count: number): StageBands {
  return { power: new Float32Array(count), pan: new Float32Array(count), spread: new Float32Array(count) };
}

/** Inputs are getFloatFrequencyData dB per bin; -Infinity is zero power.
 *  Every branch ends in a finite number: a silent or one-sided band must not
 *  put NaN into a dot's position. */
export function measureStageBands(dbL: Float32Array, dbR: Float32Array, dbM: Float32Array, edges: Int32Array, out: StageBands): void {
  const bands = edges.length - 1;
  for (let b = 0; b < bands; b++) {
    let pl = 0, pr = 0, pm = 0;
    for (let i = edges[b]; i < edges[b + 1]; i++) {
      pl += 10 ** (dbL[i] / 10);
      pr += 10 ** (dbR[i] / 10);
      pm += 10 ** (dbM[i] / 10);
    }
    const sum = pl + pr;
    if (!(sum > 0)) {
      out.power[b] = 0;
      out.pan[b] = 0;
      out.spread[b] = 0;
      continue;
    }
    out.power[b] = sum / 2;
    out.pan[b] = (pr - pl) / sum;
    const lo = Math.min(pl, pr), hi = Math.max(pl, pr);
    if (lo <= POINT_SOURCE_RATIO * hi) {
      // One side is silent or negligible: correlation is undefined (0/0), and
      // a hard-panned source is a point, not a wide one.
      out.spread[b] = 0;
      continue;
    }
    const rho = Math.min(1, Math.max(-1, (2 * pm - sum / 2) / Math.sqrt(pl * pr)));
    out.spread[b] = (1 - rho) / 2;
  }
}

// ── Part summary ──────────────────────────────────────────────────────────

export interface StagePart {
  powerDb: number;
  pan: number;
  panSpread: number;
  log2Hz: number;
  log2HzSpread: number;
}

/** Power-weighted mean and standard deviation over the bands at or above
 *  `minPower`. powerDb is the sum over those same bands. */
export function summarizeStagePart(bands: StageBands, centresHz: Float32Array, minPower: number): StagePart {
  let total = 0, pan = 0, pan2 = 0, lg = 0, lg2 = 0;
  for (let b = 0; b < bands.power.length; b++) {
    const w = bands.power[b];
    if (!(w >= minPower) || !(w > 0)) continue;
    const l = Math.log2(centresHz[b]);
    total += w;
    pan += w * bands.pan[b];
    pan2 += w * bands.pan[b] * bands.pan[b];
    lg += w * l;
    lg2 += w * l * l;
  }
  if (!(total > 0)) return { powerDb: -Infinity, pan: 0, panSpread: 0, log2Hz: 0, log2HzSpread: 0 };
  const meanPan = pan / total, meanLg = lg / total;
  return {
    powerDb: 10 * Math.log10(total),
    pan: meanPan,
    panSpread: Math.sqrt(Math.max(0, pan2 / total - meanPan * meanPan)),
    log2Hz: meanLg,
    log2HzSpread: Math.sqrt(Math.max(0, lg2 / total - meanLg * meanLg)),
  };
}
