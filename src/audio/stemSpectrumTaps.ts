// The spectrum's analysers, and how they hang off the player.
//
// Kept apart from the component so `npm run check:stems` part D wires them
// exactly as the screen does, instead of restating the wiring in the probe.

export const SPECTRUM_FFT_SIZE = 4096;
// The player's outputs 0 and 1 are the sound and the raw capture; the four
// stems, before gain, are outputs 2 to 5 in STEM_ORDER.
const FIRST_STEM_OUTPUT = 2;
const STEM_COUNT = 4;

export function createSpectrumAnalysers(ctx: BaseAudioContext): AnalyserNode[] {
  return Array.from({ length: STEM_COUNT }, () => {
    // The floor is the -90 dBFS silence rule's, with room under it.
    return new AnalyserNode(ctx, {
      fftSize: SPECTRUM_FFT_SIZE,
      smoothingTimeConstant: 0.7,
      minDecibels: -110,
      maxDecibels: 0,
    });
  });
}

/**
 * Each analyser is a LEAF on its own output: nothing between the player and
 * it, and nothing after it. That is load-bearing for the sound. Measured on
 * Electron 33.4.11, a worklet with no output connected is still pulled, but
 * one with an output left on a dead end is not, so a GainNode parked between
 * an output and its analyser stopped the player outright, and output 0 is the
 * sound the user hears. check:stems part D, spectrum-taps-leave-sound-path.
 */
export function connectSpectrumTaps(node: AudioWorkletNode, analysers: readonly AnalyserNode[]): void {
  analysers.forEach((analyser, i) => node.connect(analyser, FIRST_STEM_OUTPUT + i));
}

/** Safe on a node that was already disposed: a dead player's outputs are gone with it. */
export function disconnectSpectrumTaps(node: AudioWorkletNode, analysers: readonly AnalyserNode[]): void {
  analysers.forEach((analyser, i) => {
    try {
      node.disconnect(analyser, FIRST_STEM_OUTPUT + i);
    } catch {
      // Disposed, or never connected: either way there is nothing to undo.
    }
  });
}
