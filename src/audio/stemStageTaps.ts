// The stereo stage's analysers, and how they hang off the player.
//
// Per stem: a mid analyser on the output (the downmix, which is what the
// spectrum hears), and a left and a right behind a ChannelSplitterNode. The
// stage needs the three to tell a centred part from a wide one.
//
// Measured on Electron 33.4.11: a splitter between the player's output and two
// leaf analysers hears each channel exactly, whether it is attached before a
// render or during one. check:stems part D asserts it per stem. If an engine
// update ever makes one side's analyser hear silence, every dot goes to the
// opposite edge; if both hear silence, nothing draws; if both hear the
// downmix, every dot lands dead centre. Nothing errors in any of them, which
// is why part D compares samples.
//
// Kept apart from the component so part D wires them exactly as the screen
// does, instead of restating the wiring in the probe.

import { FIRST_STEM_OUTPUT, STEM_COUNT } from './stemSpectrumTaps';
import { STAGE_FFT_SIZE, STAGE_SMOOTHING } from './stemStage';

/** Each array is in STEM_ORDER. */
export interface StageTaps {
  mid: AnalyserNode[];
  left: AnalyserNode[];
  right: AnalyserNode[];
  splitters: ChannelSplitterNode[];
}

function createAnalyser(ctx: BaseAudioContext): AnalyserNode {
  // The floor is the -90 dBFS silence rule's, with room under it.
  return new AnalyserNode(ctx, {
    fftSize: STAGE_FFT_SIZE,
    smoothingTimeConstant: STAGE_SMOOTHING,
    minDecibels: -110,
    maxDecibels: 0,
  });
}

/** The splitter-to-analyser links are made here, once; only the player's side comes and goes. */
export function createStageTaps(ctx: BaseAudioContext): StageTaps {
  const taps: StageTaps = { mid: [], left: [], right: [], splitters: [] };
  for (let i = 0; i < STEM_COUNT; i++) {
    const splitter = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const left = createAnalyser(ctx);
    const right = createAnalyser(ctx);
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    taps.mid.push(createAnalyser(ctx));
    taps.left.push(left);
    taps.right.push(right);
    taps.splitters.push(splitter);
  }
  return taps;
}

/**
 * Leaves, like the spectrum's: nothing here has a path to the destination, so
 * the player's outputs and the sound are untouched. Chromium pulls an
 * AnalyserNode with no outputs on its own, and the splitter is pulled through
 * the analysers behind it.
 */
export function connectStageTaps(node: AudioWorkletNode, taps: StageTaps): void {
  for (let i = 0; i < STEM_COUNT; i++) {
    node.connect(taps.mid[i], FIRST_STEM_OUTPUT + i);
    node.connect(taps.splitters[i], FIRST_STEM_OUTPUT + i);
  }
}

/** Safe on a node that was already disposed: a dead player's outputs are gone with it. */
export function disconnectStageTaps(node: AudioWorkletNode, taps: StageTaps): void {
  for (let i = 0; i < STEM_COUNT; i++) {
    for (const target of [taps.mid[i], taps.splitters[i]]) {
      try {
        node.disconnect(target, FIRST_STEM_OUTPUT + i);
      } catch {
        // Disposed, or never connected: either way there is nothing to undo.
      }
    }
  }
}
