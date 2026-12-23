// Timing and mix maths for the Stems screen. Import-free on purpose:
// `npm run check:stems` compiles this standalone and runs it under plain node,
// which cannot resolve an extensionless relative import.

// ── Separation ────────────────────────────────────────────────────────────

/** The model's rate. Audio is resampled to this going in and back out. */
export const SEPARATION_RATE_HZ = 44100;
/** One model window: 7.8 s at 44.1 kHz. */
export const WINDOW_FRAMES = 343980;
/** Latency the windowing itself adds before an output region is complete. */
export const ALGORITHMIC_DELAY_S = 2.75;
/** Headroom on top of the slowest window, so a jittery one does not underrun. */
export const SAFETY_S = 0.25;
/** A window slower than this cannot keep up with a 2 s hop: refuse to start. */
export const MAX_WINDOW_MS = 1500;
/** Web Audio's render quantum; the delay line must be a whole number of them. */
export const RENDER_QUANTUM_FRAMES = 128;
export const INPUT_BATCH_FRAMES = 2048;
export const ENVELOPE_INTERVAL_MS = 10;
export const ENVELOPE_POINTS_PER_POST = 5;
/** Ramp for a gain change; a step would click on every solo or mute. */
export const GAIN_RAMP_S = 0.02;
/** Windows run before D is measured. The first is discarded: it pays the model's compile. */
export const WARMUP_WINDOWS = 4;

// ── Stems ─────────────────────────────────────────────────────────────────

/** The wire and model order. Gains and envelope lanes index by this. */
export const STEM_ORDER = ['drums', 'bass', 'other', 'vocals'] as const;
/** The screen order. */
export const STEM_DISPLAY_ORDER = ['vocals', 'drums', 'bass', 'other'] as const;
export type StemName = (typeof STEM_ORDER)[number];

// ── Delay ─────────────────────────────────────────────────────────────────

export type StemsDelay =
  | { kind: 'ok'; delayS: number; slowestMs: number }
  | { kind: 'too-slow'; slowestMs: number };

/** D from the warm-up window timings. The first is dropped (model compile).
 *  With nothing left it is too-slow at Infinity: guessing D would play the
 *  stems against the wrong moment of the song. */
export function computeStemsDelay(warmupMs: readonly number[]): StemsDelay {
  const rest = warmupMs.slice(1);
  const slowest = rest.length > 0 ? Math.max(...rest) : Infinity;
  if (slowest > MAX_WINDOW_MS) return { kind: 'too-slow', slowestMs: slowest };
  return { kind: 'ok', delayS: ALGORITHMIC_DELAY_S + slowest / 1000 + SAFETY_S, slowestMs: slowest };
}

/** D in whole render quanta at the context rate, rounded up. */
export function delayFrames(delayS: number, sampleRate: number): number {
  return Math.ceil((delayS * sampleRate) / RENDER_QUANTUM_FRAMES) * RENDER_QUANTUM_FRAMES;
}

// ── Mix ───────────────────────────────────────────────────────────────────

export interface StemPart {
  /** A literal gain, 0 to 1. No boost, no limiter. */
  level: number;
  solo: boolean;
  mute: boolean;
}
export type StemMix = Record<StemName, StemPart>;

export const UNITY_MIX: StemMix = {
  drums: { level: 1, solo: false, mute: false },
  bass: { level: 1, solo: false, mute: false },
  other: { level: 1, solo: false, mute: false },
  vocals: { level: 1, solo: false, mute: false },
};

/** Gains in STEM_ORDER. Mute beats solo: a part both soloed and muted is silent. */
export function effectiveGains(mix: StemMix): { gains: [number, number, number, number]; unity: boolean } {
  const anySolo = STEM_ORDER.some((s) => mix[s].solo);
  const g = STEM_ORDER.map((s) => {
    const p = mix[s];
    return !p.mute && (!anySolo || p.solo) ? p.level : 0;
  }) as [number, number, number, number];
  return { gains: g, unity: g.every((x) => x === 1) };
}
