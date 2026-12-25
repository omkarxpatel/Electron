// Turns one analyser frame into the five 0..1 numbers the show runs on.
// Import-free (bar `import type`) so check:stage can run it under plain node.
import type { Features } from './types';

// ── Constants ─────────
export const SPECTRUM_BANDS = 32;
/** Release half-life of every adaptive peak. Attack is instant. */
export const AGC_HALF_LIFE_S = 4;
/**
 * A band quieter than this reads 0. Without it the AGC would stretch the
 * noise floor of a silent input up to 1 and the lights would dance to hiss.
 */
export const GATE_DBFS = -70;
/**
 * Level features are measured in dB above the gate, then divided by their
 * peak. The peak never falls below this, so a whisper that barely clears the
 * gate cannot read 1 just because it is the loudest thing lately.
 */
const LEVEL_PEAK_FLOOR_DB = 6;
/** Same idea for flux, in linear amplitude summed over a band's bins. */
const FLUX_PEAK_FLOOR = 1e-3;
/**
 * Flux is also divided by at least this multiple of the band's summed
 * magnitude in the PREVIOUS frame: the bed the onset lands on, not bed plus
 * onset, which would cap a kick over a held bassline near 0.65.
 * Frame-to-frame jitter in steady noise is about 0.1 of the magnitude, so it reads ~0.1; a real onset, which is most of the band's
 * energy arriving at once, reads near 1. Without it, a breakdown lets the
 * peak decay to the absolute floor and noise just over the gate (hats
 * especially, 850 bins of it) normalises to a kick of 1.
 */
const FLUX_REL_FLOOR = 1;

const SPECTRUM_LO_HZ = 40;
const SPECTRUM_HI_HZ = 16000;

/** Band edges from the spec's table. */
const KICK_HZ: [number, number] = [40, 120];
const BASS_HZ: [number, number] = [40, 250];
const HATS_HZ: [number, number] = [6000, 16000];
const VOCALS_HZ: [number, number] = [300, 3000];
const LEVEL_HZ: [number, number] = [40, 16000];

// ── State ─────────
interface Range { lo: number; hi: number }

interface Layout {
  sampleRate: number;
  fftSize: number;
  kick: Range;
  bass: Range;
  hats: Range;
  vocals: Range;
  level: Range;
  bands: Range[];
  /** Highest bin any feature reads; bins above it are never converted. */
  top: number;
}

export interface FeatureState {
  layout: Layout | null;
  /** Linear amplitude of this and the previous frame, swapped each call. */
  mag: Float32Array;
  prev: Float32Array;
  hasPrev: boolean;
  tS: number | null;
  peakKick: number;
  peakBass: number;
  peakHats: number;
  peakVocals: number;
  peakLevel: number;
  peakSpectrum: number;
}

export function createFeatureState(): FeatureState {
  return {
    layout: null,
    mag: new Float32Array(0),
    prev: new Float32Array(0),
    hasPrev: false,
    tS: null,
    peakKick: FLUX_PEAK_FLOOR,
    peakBass: LEVEL_PEAK_FLOOR_DB,
    peakHats: FLUX_PEAK_FLOOR,
    peakVocals: LEVEL_PEAK_FLOOR_DB,
    peakLevel: LEVEL_PEAK_FLOOR_DB,
    peakSpectrum: LEVEL_PEAK_FLOOR_DB,
  };
}

// ── Layout ─────────
/**
 * Bins whose centre (k * sampleRate / fftSize) lies in the band. A narrow
 * band at low frequency can contain no centre at all; it takes the nearest
 * bin instead of reading as permanently empty.
 */
function range(loHz: number, hiHz: number, binHz: number, maxBin: number): Range {
  let lo = Math.ceil(loHz / binHz);
  let hi = Math.floor(hiHz / binHz);
  if (hi < lo) lo = hi = Math.round((loHz + hiHz) / 2 / binHz);
  return { lo: Math.min(lo, maxBin), hi: Math.min(hi, maxBin) };
}

function buildLayout(sampleRate: number, fftSize: number): Layout {
  const binHz = sampleRate / fftSize;
  const maxBin = fftSize / 2 - 1;
  const r = (b: [number, number]) => range(b[0], b[1], binHz, maxBin);
  const ratio = Math.pow(SPECTRUM_HI_HZ / SPECTRUM_LO_HZ, 1 / SPECTRUM_BANDS);
  const bands: Range[] = [];
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    bands.push(range(SPECTRUM_LO_HZ * Math.pow(ratio, i), SPECTRUM_LO_HZ * Math.pow(ratio, i + 1), binHz, maxBin));
  }
  const layout: Layout = {
    sampleRate, fftSize,
    kick: r(KICK_HZ), bass: r(BASS_HZ), hats: r(HATS_HZ), vocals: r(VOCALS_HZ), level: r(LEVEL_HZ),
    bands, top: 0,
  };
  layout.top = Math.max(layout.level.hi, layout.hats.hi, ...bands.map((b) => b.hi));
  return layout;
}

// ── Compute ─────────
/** Mean linear power of a band, in dBFS. -Infinity for true silence. */
function bandDb(mag: Float32Array, r: Range): number {
  let sum = 0;
  for (let k = r.lo; k <= r.hi; k++) sum += mag[k] * mag[k];
  return 10 * Math.log10(sum / (r.hi - r.lo + 1));
}

function magSum(mag: Float32Array, r: Range): number {
  let sum = 0;
  for (let k = r.lo; k <= r.hi; k++) sum += mag[k];
  return sum;
}

/** Positive spectral flux over a band, linear amplitude. */
function flux(mag: Float32Array, prev: Float32Array, r: Range): number {
  let sum = 0;
  for (let k = r.lo; k <= r.hi; k++) {
    const d = mag[k] - prev[k];
    if (d > 0) sum += d;
  }
  return sum;
}

/** dB above the gate, 0 when the band is gated (or -Infinity, or NaN). */
function aboveGate(db: number): number {
  return db > GATE_DBFS ? db - GATE_DBFS : 0;
}

/**
 * `binsDb` is dBFS per bin, as getFloatFrequencyData fills it. Runs at 60 Hz
 * in the main window, so the only allocation is the returned object.
 */
export function computeFeatures(
  s: FeatureState,
  binsDb: Float32Array,
  sampleRate: number,
  fftSize: number,
  tS: number,
): { features: Features; spectrum: number[] } {
  let L = s.layout;
  if (!L || L.sampleRate !== sampleRate || L.fftSize !== fftSize) {
    L = s.layout = buildLayout(sampleRate, fftSize);
    s.mag = new Float32Array(L.top + 1);
    s.prev = new Float32Array(L.top + 1);
    // A changed layout makes the old frame meaningless: without this the
    // first frame after a device change reads as one enormous kick.
    s.hasPrev = false;
  }

  const dt = s.tS === null ? 0 : Math.max(0, tS - s.tS);
  s.tS = tS;
  const decay = Math.pow(0.5, dt / AGC_HALF_LIFE_S);

  // dBFS to linear amplitude, once per bin.
  const mag = s.mag;
  for (let k = 0; k <= L.top; k++) mag[k] = Math.pow(10, binsDb[k] / 20);
  if (!s.hasPrev) {
    // No earlier frame: treat it as steady rather than as a jump from silence.
    s.prev.set(mag);
    s.hasPrev = true;
  }

  // Flux features.
  const gKick = bandDb(mag, L.kick) > GATE_DBFS;
  const gHats = bandDb(mag, L.hats) > GATE_DBFS;
  const fKick = gKick ? flux(mag, s.prev, L.kick) : 0;
  const fHats = gHats ? flux(mag, s.prev, L.hats) : 0;
  s.peakKick = Math.max(fKick, s.peakKick * decay, FLUX_PEAK_FLOOR);
  s.peakHats = Math.max(fHats, s.peakHats * decay, FLUX_PEAK_FLOOR);
  const dKick = Math.max(s.peakKick, FLUX_REL_FLOOR * magSum(s.prev, L.kick));
  const dHats = Math.max(s.peakHats, FLUX_REL_FLOOR * magSum(s.prev, L.hats));

  // Level features, in dB above the gate.
  const xBass = aboveGate(bandDb(mag, L.bass));
  const xVocals = aboveGate(bandDb(mag, L.vocals));
  const xLevel = aboveGate(bandDb(mag, L.level));
  s.peakBass = Math.max(xBass, s.peakBass * decay, LEVEL_PEAK_FLOOR_DB);
  s.peakVocals = Math.max(xVocals, s.peakVocals * decay, LEVEL_PEAK_FLOOR_DB);
  s.peakLevel = Math.max(xLevel, s.peakLevel * decay, LEVEL_PEAK_FLOOR_DB);

  // Spectrum: one shared peak, so the bands keep their shape against each other.
  const spectrum: number[] = new Array<number>(SPECTRUM_BANDS).fill(0);
  let top = 0;
  for (let i = 0; i < SPECTRUM_BANDS; i++) {
    const x = aboveGate(bandDb(mag, L.bands[i]));
    spectrum[i] = x;
    if (x > top) top = x;
  }
  s.peakSpectrum = Math.max(top, s.peakSpectrum * decay, LEVEL_PEAK_FLOOR_DB);
  for (let i = 0; i < SPECTRUM_BANDS; i++) spectrum[i] = Math.min(1, spectrum[i] / s.peakSpectrum);

  // This frame becomes the previous one.
  const t = s.prev;
  s.prev = mag;
  s.mag = t;

  return {
    features: {
      kick: Math.min(1, fKick / dKick),
      bass: Math.min(1, xBass / s.peakBass),
      hats: Math.min(1, fHats / dHats),
      vocals: Math.min(1, xVocals / s.peakVocals),
      level: Math.min(1, xLevel / s.peakLevel),
    },
    spectrum,
  };
}
