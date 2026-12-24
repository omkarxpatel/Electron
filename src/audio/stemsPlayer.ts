import {
  ENVELOPE_INTERVAL_MS,
  ENVELOPE_POINTS_PER_POST,
  GAIN_RAMP_S,
  INPUT_BATCH_FRAMES,
  STEM_ORDER,
} from './stemsTiming';

/**
 * The Stems screen's audio thread. One worklet takes the capture, posts it
 * out to be separated, and plays the stems that come back exactly D frames
 * after the capture they were made from: output frame n plays source frame
 * n − D.
 *
 * One processor for both directions because the stems come back keyed by the
 * frame indices the batches went out with, and only the thread that numbered
 * the batches can line those indices up with what it is playing.
 *
 * Six stereo outputs:
 *   0    Σ gainᵢ · stemᵢ: the sound path.
 *   1    the raw capture, D late: the measurement taps. Measuring the stem mix
 *        would record a soloed vocal as the whole track, and measuring the
 *        live capture would credit the first D of each song to the one before.
 *   2–5  each stem, pre-gain, in STEM_ORDER: the spectrum, which shows every
 *        part even while one is soloed.
 *
 * When a frame's stems have not arrived in time the player is late, and
 * output 0 never leaves a gap. At unity it plays the raw capture, which is the
 * same sound. Otherwise it plays silence, because the original would bring
 * back the parts the user cut. Each transition is announced.
 */

const PROCESSOR_NAME = 'stems-player';
const CHANNELS = 2;

// ── Output layout ─────────────────────────────────────────────────────────
// The engine wires the first two; the spectrum's analysers read the rest.
export const MIX_OUTPUT = 0;
export const RAW_OUTPUT = 1;
const FIRST_STEM_OUTPUT = 2;
const OUTPUT_COUNT = FIRST_STEM_OUTPUT + STEM_ORDER.length;

/**
 * Plain JS, loaded from a blob: URL as `loudnessTap.ts` does, which keeps it
 * out of the Vite build graph. Every number it needs arrives through
 * processorOptions, and the layout and param names are spliced in from the
 * constants above, so nothing here can drift from the main thread's view.
 */
const PROCESSOR_SOURCE = `
const GAIN_PARAMS = ${JSON.stringify(STEM_ORDER)};
const MIX_OUTPUT = ${MIX_OUTPUT};
const RAW_OUTPUT = ${RAW_OUTPUT};
const FIRST_STEM_OUTPUT = ${FIRST_STEM_OUTPUT};

class StemsPlayerProcessor extends AudioWorkletProcessor {
  // A fresh player starts at unity, as every part does when the screen opens.
  static get parameterDescriptors() {
    return GAIN_PARAMS.map((name) => ({ name, defaultValue: 1 }));
  }

  constructor(options) {
    super();
    const o = options.processorOptions;
    this.delayFrames = o.delayFrames;
    this.ringFrames = o.ringFrames;
    this.mask = o.ringFrames - 1;
    this.channels = o.channels;
    this.batchFrames = o.batchFrames;
    this.envelopeFrames = o.envelopeIntervalFrames;
    this.envelopeFloats = o.envelopePointsPerPost * GAIN_PARAMS.length;
    // Both rings are keyed by source frame: frame f lives in slot f & mask.
    this.raw = [];
    for (let c = 0; c < this.channels; c++) this.raw.push(new Float32Array(this.ringFrames));
    // One ring per wire plane: stem i, channel c is plane i * channels + c.
    this.stems = [];
    for (let p = 0; p < GAIN_PARAMS.length * this.channels; p++) this.stems.push(new Float32Array(this.ringFrames));
    // The source frame each stems slot holds, -1 until it holds one. A frame
    // plays from stems only if its slot holds exactly that frame, and that is
    // the whole validity rule. The plan specified one contiguous [start, end)
    // range, restarted by any chunk that does not begin at end. That rule
    // discards stems already delivered whenever a chunk arrives ahead of a
    // gap: every frame between the playhead and the gap goes late, 2.5 s
    // early in check:stems' late case. Per-slot tags are used for that
    // reason, and an overwritten slot reads as late instead of as the wrong
    // moment of the song.
    this.held = new Float64Array(this.ringFrames).fill(-1);
    this.f0 = -1;
    // Source frames below this have been played.
    this.playedEnd = -Infinity;
    this.batch = new Float32Array(this.batchFrames * this.channels);
    this.batchStart = 0;
    this.batchFill = 0;
    this.peaks = new Float64Array(GAIN_PARAMS.length);
    this.envelope = new Float32Array(this.envelopeFloats);
    this.envelopePoint = 0;
    this.envelopeFill = 0;
    // This quantum's gain arrays, one per stem, so process() allocates nothing.
    this.gains = new Array(GAIN_PARAMS.length);
    this.late = false;
    this.started = false;
    this.stopped = false;
    this.port.onmessage = (e) => this.receive(e.data);
  }

  receive(d) {
    if (this.stopped) return;
    if (d.kind === 'stop') {
      // Let the rings go now: they are megabytes, and a disposed node lives
      // on until the context lets go of it.
      this.stopped = true;
      this.raw = this.stems = this.held = this.batch = null;
      return;
    }
    const end = d.startFrame + d.frames;
    // Wholly played: nothing in it can be heard any more.
    if (end <= this.playedEnd) return;
    // A chunk straddling the playhead keeps the part still to come, so a
    // helper that fell behind is heard again from this chunk, not the next.
    const skip = Math.max(0, this.playedEnd - d.startFrame);
    const start = d.startFrame + skip;
    const count = end - start;
    // At most two runs of the ring: up to its end, then on from slot 0.
    const at = start & this.mask;
    const head = Math.min(count, this.ringFrames - at);
    for (let p = 0; p < this.stems.length; p++) {
      const from = p * d.frames + skip;
      this.stems[p].set(d.planar.subarray(from, from + head), at);
      if (head < count) this.stems[p].set(d.planar.subarray(from + head, from + count), 0);
    }
    for (let j = 0; j < count; j++) this.held[(start + j) & this.mask] = start + j;
  }

  process(inputs, outputs, parameters) {
    if (this.stopped) return false;
    const channels = this.channels;
    const frames = outputs[MIX_OUTPUT][0].length;
    const first = currentFrame;
    if (this.f0 < 0) {
      this.f0 = first;
      this.batchStart = first;
    }
    // A disconnected input has no channels. It counts as silence, so the
    // batches stay contiguous and the delay line keeps time.
    const input = inputs[0];
    const live = input.length > 0;
    for (let i = 0; i < GAIN_PARAMS.length; i++) this.gains[i] = parameters[GAIN_PARAMS[i]];

    for (let k = 0; k < frames; k++) {
      const n = first + k;
      const w = n & this.mask;
      for (let c = 0; c < channels; c++) {
        const x = live ? input[c][k] : 0;
        this.raw[c][w] = x;
        this.batch[this.batchFill * channels + c] = x;
      }
      if (++this.batchFill === this.batchFrames) this.postBatch();

      const s = n - this.delayFrames;
      if (s < this.f0) {
        // The fill: nothing this player captured is D old yet.
        for (let o = 0; o < outputs.length; o++) for (let c = 0; c < channels; c++) outputs[o][c][k] = 0;
      } else {
        const r = s & this.mask;
        const fromStems = this.held[r] === s;
        if (fromStems) this.playStems(outputs, k, r);
        else this.playLate(outputs, k, r);
        if (fromStems === this.late) {
          this.late = !fromStems;
          this.port.postMessage({ kind: 'late', late: this.late });
        }
      }
      if (++this.envelopeFill === this.envelopeFrames) this.pushPoint();
    }
    this.playedEnd = first + frames - this.delayFrames;
    return true;
  }

  playStems(outputs, k, r) {
    if (!this.started) {
      this.started = true;
      this.port.postMessage({ kind: 'stems-started' });
    }
    for (let c = 0; c < this.channels; c++) {
      let mix = 0;
      for (let i = 0; i < GAIN_PARAMS.length; i++) {
        const v = this.stems[i * this.channels + c][r];
        const g = this.gains[i];
        mix += (g.length > 1 ? g[k] : g[0]) * v;
        outputs[FIRST_STEM_OUTPUT + i][c][k] = v;
        const a = Math.abs(v);
        if (a > this.peaks[i]) this.peaks[i] = a;
      }
      outputs[MIX_OUTPUT][c][k] = mix;
      outputs[RAW_OUTPUT][c][k] = this.raw[c][r];
    }
  }

  playLate(outputs, k, r) {
    // Unity is read off the gains applied at this very frame: every one
    // exactly 1, the test effectiveGains makes. Read from the params, it
    // switches on the frame the ramp does, never a quantum off it.
    let unity = true;
    for (let i = 0; i < GAIN_PARAMS.length; i++) {
      const g = this.gains[i];
      if ((g.length > 1 ? g[k] : g[0]) !== 1) unity = false;
    }
    for (let c = 0; c < this.channels; c++) {
      const x = this.raw[c][r];
      outputs[MIX_OUTPUT][c][k] = unity ? x : 0;
      outputs[RAW_OUTPUT][c][k] = x;
      for (let i = 0; i < GAIN_PARAMS.length; i++) outputs[FIRST_STEM_OUTPUT + i][c][k] = 0;
    }
  }

  postBatch() {
    // Transferred: the main thread owns this buffer now, so start another.
    this.port.postMessage({ kind: 'input', startFrame: this.batchStart, interleaved: this.batch }, [this.batch.buffer]);
    this.batch = new Float32Array(this.batchFrames * this.channels);
    this.batchStart += this.batchFrames;
    this.batchFill = 0;
  }

  // One point per interval of output: each stem's peak over L and R, pre-gain.
  // Fill and late frames add nothing, so their intervals read 0.
  pushPoint() {
    const stems = GAIN_PARAMS.length;
    for (let i = 0; i < stems; i++) {
      this.envelope[this.envelopePoint * stems + i] = this.peaks[i];
      this.peaks[i] = 0;
    }
    this.envelopeFill = 0;
    if (++this.envelopePoint * stems === this.envelopeFloats) {
      this.port.postMessage({ kind: 'envelope', points: this.envelope }, [this.envelope.buffer]);
      this.envelope = new Float32Array(this.envelopeFloats);
      this.envelopePoint = 0;
    }
  }
}
registerProcessor(${JSON.stringify(PROCESSOR_NAME)}, StemsPlayerProcessor);
`;

/** `registerProcessor` throws on a duplicate name, and a rebuilt graph may
 *  reuse a context. Registration is per-context, and what is kept is the
 *  load itself, not a flag set once it has finished: with a flag, two
 *  players created at once on one context, as a quick close and reopen can
 *  do, both added the module. Measured on Electron 33, the second load's
 *  duplicate registerProcessor throws inside the worklet scope, addModule
 *  resolves anyway, and the only trace is an "Uncaught" console error. With
 *  the promise kept, the second create waits on the first one's load. A
 *  rejection is kept too, not retried: its known causes, a policy refusing
 *  blob: modules or a closed context, do not clear. */
const registrations = new WeakMap<BaseAudioContext, Promise<void>>();

function ensureRegistered(ctx: BaseAudioContext): Promise<void> {
  let registration = registrations.get(ctx);
  if (!registration) {
    registration = addProcessorModule(ctx);
    registrations.set(ctx, registration);
  }
  return registration;
}

async function addProcessorModule(ctx: BaseAudioContext): Promise<void> {
  const url = URL.createObjectURL(new Blob([PROCESSOR_SOURCE], { type: 'application/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── Player ────────────────────────────────────────────────────────────────

export type StemsPlayerEvent =
  | { kind: 'stems-started' }
  | { kind: 'late'; late: boolean }
  | { kind: 'envelope'; points: Float32Array };

/** Everything the processor posts. Batches go to onInput, the rest to onEvent as they are. */
type FromProcessor = StemsPlayerEvent | { kind: 'input'; startFrame: number; interleaved: Float32Array };

export interface StemsPlayer {
  /** One stereo input, the capture. Six stereo outputs, laid out as above. */
  node: AudioWorkletNode;
  sampleRate: number;
  delayFrames: number;
  /** The timeline this player plays. Stems from any other are dropped. */
  generation: number;
  /** Stems for source frames [startFrame, startFrame + frames), planar in the
   *  wire order: stem-major in STEM_ORDER, then L, R. */
  pushStems(generation: number, startFrame: number, frames: number, planar: Float32Array): void;
  /** Literal gains in STEM_ORDER, each ramped linearly over GAIN_RAMP_S.
   *
   *  `unity` is effectiveGains' verdict on these gains, and it is unused:
   *  the processor derives unity itself, as every gain exactly 1 at the frame
   *  it is playing. Derived there, the late path switches on the very frame a
   *  ramp reaches or leaves 1. A flag would arrive by message, on whichever
   *  quantum the audio thread read it before, and would disagree with the
   *  gains for the length of every ramp. The parameter stays so the session
   *  can pass effectiveGains' verdict as it stands. */
  setGains(gains: readonly number[], unity: boolean): void;
  /** Contiguous INPUT_BATCH_FRAMES-frame batches of the capture, interleaved
   *  L, R, keyed by the context frame of their first sample. Batches posted
   *  before this is called are queued, the oldest dropped beyond D + 1 s, and
   *  handed over in order inside the call. */
  onInput(cb: (startFrame: number, interleaved: Float32Array) => void): void;
  /** Events posted before this is called are queued and handed over in order
   *  inside the call. */
  onEvent(cb: (e: StemsPlayerEvent) => void): void;
  dispose(): void;
}

/**
 * Build the player. Unlike the loudness tap this rejects rather than
 * returning null: Stems cannot degrade to "no stems", so the caller has to
 * show why it failed.
 */
export async function createStemsPlayer(
  ctx: BaseAudioContext,
  opts: { delayFrames: number; generation: number },
): Promise<StemsPlayer> {
  await ensureRegistered(ctx);
  const rate = ctx.sampleRate;
  const node = new AudioWorkletNode(ctx, PROCESSOR_NAME, {
    numberOfInputs: 1,
    numberOfOutputs: OUTPUT_COUNT,
    outputChannelCount: Array.from({ length: OUTPUT_COUNT }, () => CHANNELS),
    // Explicit, so a mono capture is upmixed to both channels rather than
    // arriving as one.
    channelCount: CHANNELS,
    channelCountMode: 'explicit',
    processorOptions: {
      delayFrames: opts.delayFrames,
      // D of capture behind the playhead plus a second of headroom, so
      // neither the delay line nor stems that land early lap the playhead.
      // A power of two, so a frame's slot is a mask.
      ringFrames: nextPowerOfTwo(opts.delayFrames + rate),
      channels: CHANNELS,
      batchFrames: INPUT_BATCH_FRAMES,
      envelopeIntervalFrames: Math.round((ENVELOPE_INTERVAL_MS / 1000) * rate),
      envelopePointsPerPost: ENVELOPE_POINTS_PER_POST,
    },
  });

  // ── Listeners ───────────────────────────────────────────────────────────
  // The processor posts from its first quantum, but the session registers
  // onInput and onEvent only once the engine reports the player ready, a
  // React commit later. A batch dropped in that gap starts the helper's
  // timeline after f0, so the player announces late for its first frames:
  // raw at unity, silence at a cut, an amber flash on every open. A dropped
  // stems-started or late leaves the status wrong for the whole session. So
  // both are queued from the moment the node exists, and registering a
  // listener flushes its queue in order before anything is delivered live.
  //
  // The input queue holds D + 1 s of batches at most, the span the ring is
  // sized for.
  // An older batch could only make stems for frames already played, so it
  // goes, and only from the front: the helper takes the first batch's start
  // as its timeline's origin and refuses a gap, so what stays must be
  // contiguous. Events are not capped. Envelope points are the bulk, about
  // 20 posts a second, and the session registers onEvent as soon as the
  // player is ready.
  const inputQueueBatches = Math.ceil((opts.delayFrames + rate) / INPUT_BATCH_FRAMES);
  const queuedInput: { startFrame: number; interleaved: Float32Array }[] = [];
  const queuedEvents: StemsPlayerEvent[] = [];
  let inputListener: ((startFrame: number, interleaved: Float32Array) => void) | null = null;
  let eventListener: ((e: StemsPlayerEvent) => void) | null = null;
  node.port.onmessage = (e: MessageEvent<FromProcessor>) => {
    const m = e.data;
    if (m.kind === 'input') {
      if (inputListener) inputListener(m.startFrame, m.interleaved);
      else if (queuedInput.push(m) > inputQueueBatches) queuedInput.shift();
    } else if (eventListener) eventListener(m);
    else queuedEvents.push(m);
  };

  // A throw inside process() kills the processor for good, and silently: the
  // sound path goes quiet, no late event is sent, and the node still looks
  // connected. Nothing here can revive it, so it says so.
  node.onprocessorerror = () => {
    console.error(
      'stemsPlayer: the stems-player worklet processor stopped. The stem mix is ' +
        'silent until Stems is opened again.',
    );
  };

  // The gains are AudioParam automation, not port messages. A message takes
  // effect on whichever quantum the audio thread happens to read it before,
  // so a solo could start its ramp a quantum late; automation lands on the
  // frame it names. That is why no ramp length goes to the processor: the
  // ramp is scheduled here, a whole number of frames long.
  const rampS = Math.round(GAIN_RAMP_S * rate) / rate;
  const gains = STEM_ORDER.map((name) => ({ param: node.parameters.get(name)!, fromS: 0, from: 1, toS: 0, to: 1 }));

  return {
    node,
    sampleRate: rate,
    delayFrames: opts.delayFrames,
    generation: opts.generation,
    pushStems(generation, startFrame, frames, planar) {
      // Stems from another generation were cut from a timeline this player
      // never captured. Played, they would be the wrong moment of the song.
      if (generation !== opts.generation) return;
      node.port.postMessage({ kind: 'stems', startFrame, frames, planar });
    },
    setGains(next, _unity) {
      const at = ctx.currentTime;
      gains.forEach((g, i) => {
        // Anchor the new ramp where the old one stands at `at`, worked out
        // from what was scheduled. A linear ramp starts at the previous
        // event, so without the anchor a solo made a second after the last
        // change would ramp over that whole second instead of GAIN_RAMP_S.
        // The cancel drops the rest of a ramp still under way, for a change
        // made inside one.
        const now = at >= g.toS ? g.to : g.from + ((g.to - g.from) * (at - g.fromS)) / (g.toS - g.fromS);
        g.param.cancelScheduledValues(at);
        g.param.setValueAtTime(now, at);
        g.param.linearRampToValueAtTime(next[i], at + rampS);
        g.fromS = at;
        g.from = now;
        g.toS = at + rampS;
        g.to = next[i];
      });
    },
    onInput(cb) {
      inputListener = cb;
      for (const m of queuedInput.splice(0)) cb(m.startFrame, m.interleaved);
    },
    onEvent(cb) {
      eventListener = cb;
      for (const m of queuedEvents.splice(0)) cb(m);
    },
    dispose() {
      inputListener = null;
      eventListener = null;
      // Up to D + 1 s of capture can be waiting here, a megabyte or two.
      queuedInput.length = 0;
      queuedEvents.length = 0;
      node.port.onmessage = null;
      // process() returns false from here, so the processor can be collected
      // instead of running for as long as the context lives.
      node.port.postMessage({ kind: 'stop' });
      try {
        node.disconnect();
      } catch {
        // Already detached during teardown.
      }
    },
  };
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
