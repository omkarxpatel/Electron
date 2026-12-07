/**
 * The transition stage's automation: what each transition does to the
 * outgoing song, and how the incoming one comes back in.
 *
 * `createTransitionStage` builds it; `useAudioEngine` puts it between the
 * A/B switch and the limiter, and `check:loudness-tap` renders the same
 * builder rather than a copy of it:
 *
 *   A/B sum → input ─┬─→ dry → filter (high-pass) ──────────────┬─→ output → limiter
 *                    └─→ send → pre → delay ⟲ feedback ──────────┘
 *                                         └─→ echoTap (analyser, a leaf)
 *
 * At rest the stage is transparent: dry at 1, the high-pass at 5 Hz, the
 * send closed so nothing reaches the delay. Downstream of every measurement
 * tap, so a fade or an echo is never folded into what the app has learned
 * about a song; upstream of the limiter, so an echo stacking on the last
 * bar cannot push the output past full scale, and upstream of the meters
 * and visuals, so they show the transition you hear.
 */

import { ECHO_DELAY_MAX_S, FILTER_REST_HZ, FILTER_SWEPT_HZ, ECHO_FEEDBACK, type SeamPlan } from './transitions';

export interface TransitionNodes {
  dry: GainNode;
  filter: BiquadFilterNode;
  send: GainNode;
  /** One render quantum, outside the loop. See LOOP_LATENCY_FRAMES. */
  pre: DelayNode;
  delay: DelayNode;
  feedback: GainNode;
  /** What is coming out of the delay line, for the DJ view's echo meter.
   *  A leaf: it reads the echo and adds nothing to the sound. Measured
   *  rather than modelled from the send and the feedback, so the meter shows
   *  the tail that is actually still ringing after the send closes. */
  echoTap: AnalyserNode;
}

export interface TransitionStage {
  input: GainNode;
  output: GainNode;
  nodes: TransitionNodes;
  disconnect: () => void;
}

/**
 * What Chromium adds to every pass round a feedback loop, in frames: one
 * render quantum. Measured, not read off the spec: a click into a 0.5 s
 * delay with feedback came back at 24000, 48128, 72256… frames at 48 kHz, so
 * every repeat after the first landed another 2.7 ms late, and six repeats
 * in the last one was 13 ms off the beat it was timed to.
 *
 * Compensated by shortening the loop by one quantum and putting that
 * quantum in front of it instead: the first repeat is then pre + (beat − q)
 * and the nth is pre + n(beat − q) + (n − 1)q, both whole beats.
 * `check:loudness-tap` asserts the repeats land on the beat, so if a
 * Chromium update changes this it fails there rather than drifting.
 */
export const LOOP_LATENCY_FRAMES = 128;

/** Build the stage, at rest: transparent until something is scheduled. */
export function createTransitionStage(ctx: BaseAudioContext): TransitionStage {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = FILTER_REST_HZ;
  filter.Q.value = Math.SQRT1_2;
  const send = ctx.createGain();
  send.gain.value = 0;
  const pre = ctx.createDelay(1);
  pre.delayTime.value = LOOP_LATENCY_FRAMES / ctx.sampleRate;
  const delay = ctx.createDelay(ECHO_DELAY_MAX_S + 0.1);
  delay.delayTime.value = 0.5;
  const feedback = ctx.createGain();
  feedback.gain.value = 0;
  const echoTap = ctx.createAnalyser();
  // Time-domain RMS only, read ten times a second: the smallest FFT will do.
  echoTap.fftSize = 256;

  input.connect(dry);
  dry.connect(filter);
  filter.connect(output);
  input.connect(send);
  send.connect(pre);
  pre.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(output);
  delay.connect(echoTap);

  const all = [input, output, dry, filter, send, pre, delay, feedback, echoTap];
  return {
    input,
    output,
    nodes: { dry, filter, send, pre, delay, feedback, echoTap },
    disconnect: () => all.forEach((n) => n.disconnect()),
  };
}

/** Samples in each gain curve. Plenty for a few seconds of ramp. */
const CURVE_POINTS = 64;

/** Equal-power halves: the out curve is cos, the in curve sin, so a fade
 *  keeps its loudness through the middle instead of sagging as a linear
 *  gain ramp does. */
function curve(from: number, to: number, shape: 'out' | 'in'): Float32Array {
  const c = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const x = i / (CURVE_POINTS - 1);
    const w = shape === 'out' ? Math.cos((x * Math.PI) / 2) : Math.sin((x * Math.PI) / 2);
    // w runs 1→0 (out) or 0→1 (in); map it onto from→to.
    c[i] = shape === 'out' ? to + (from - to) * w : from + (to - from) * w;
  }
  return c;
}

/** Hold a param where it is now and clear anything scheduled after.
 *  cancelAndHoldAtTime where it exists: plain cancelScheduledValues drops a
 *  curve that is part-way through, and the gain jumps back to wherever the
 *  last event left it, which is a click. */
function hold(param: AudioParam, at: number): void {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(at);
    return;
  }
  param.cancelScheduledValues(at);
  param.setValueAtTime(param.value, at);
}

/** Gap after a held event before the next curve starts. setValueCurveAtTime
 *  throws if any other event falls inside its span, including one at its
 *  own start time. */
const AFTER_HOLD_S = 0.005;

/**
 * Schedule the outgoing half, ending at `switchAt` (AudioContext seconds),
 * and the incoming half straight after it.
 *
 * Both halves are scheduled at once, against the predicted switch. Waiting
 * for the poll to report the new song would leave it playing at the
 * outgoing song's faded level for up to a poll and a half. If the song does
 * change before the prediction, `startIntroNow` pulls the second half in.
 */
export function scheduleSeam(n: TransitionNodes, plan: SeamPlan, switchAt: number): void {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  const outroS = plan.outroMs / 1000;
  const introS = plan.introMs / 1000;
  const start = Math.max(now + AFTER_HOLD_S, switchAt - outroS);
  const outLen = Math.max(0.05, switchAt - start);

  hold(n.dry.gain, now);
  hold(n.filter.frequency, now);
  hold(n.send.gain, now);

  switch (plan.style) {
    case 'fade': {
      n.dry.gain.setValueCurveAtTime(curve(1, 0, 'out'), start, outLen);
      n.dry.gain.setValueCurveAtTime(curve(0, 1, 'in'), switchAt + 0.001, introS);
      break;
    }
    case 'filter': {
      // The sweep is exponential because pitch is: a linear ramp would spend
      // most of its time above 600 Hz and sound like it jumped at the end.
      n.filter.frequency.setValueAtTime(FILTER_REST_HZ, start);
      n.filter.frequency.exponentialRampToValueAtTime(FILTER_SWEPT_HZ, switchAt);
      n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, switchAt + introS);
      n.dry.gain.setValueCurveAtTime(curve(1, 0.55, 'out'), start, outLen);
      n.dry.gain.setValueCurveAtTime(curve(0.55, 1, 'in'), switchAt + 0.001, introS);
      break;
    }
    case 'echo': {
      // One beat, less the quantum the loop adds back (LOOP_LATENCY_FRAMES).
      // Set while the send is still closed: moving delayTime with a tail in
      // the line would bend its pitch.
      if (plan.echoDelayS) {
        const q = LOOP_LATENCY_FRAMES / ctx.sampleRate;
        n.delay.delayTime.setValueAtTime(Math.max(q, plan.echoDelayS - q), now);
      }
      n.feedback.gain.setValueAtTime(ECHO_FEEDBACK, now);
      const beatS = plan.echoDelayS ?? 0.5;
      const sendFull = Math.min(switchAt, start + beatS);
      n.send.gain.setValueAtTime(0, start);
      n.send.gain.linearRampToValueAtTime(0.8, sendFull);
      n.send.gain.setValueAtTime(0.8, switchAt);
      // Closed over 30 ms rather than instantly: a hard edge going into the
      // delay line would click, and then click again on every repeat.
      n.send.gain.linearRampToValueAtTime(0, switchAt + 0.03);
      n.dry.gain.setValueCurveAtTime(curve(1, 0, 'out'), start, outLen);
      n.dry.gain.setValueCurveAtTime(curve(0, 1, 'in'), switchAt + 0.001, introS);
      break;
    }
  }
}

/**
 * The incoming song arrived before the predicted switch: bring it in now,
 * from wherever the outro had got to. Also closes the echo send, or the new
 * song's first beats would go into the tail of the old one.
 */
export function startIntroNow(n: TransitionNodes, plan: SeamPlan): void {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  const introS = plan.introMs / 1000;
  const fromGain = n.dry.gain.value;
  hold(n.dry.gain, now);
  hold(n.filter.frequency, now);
  hold(n.send.gain, now);
  n.send.gain.linearRampToValueAtTime(0, now + 0.03);
  n.dry.gain.setValueCurveAtTime(curve(fromGain, 1, 'in'), now + AFTER_HOLD_S, introS);
  const f = Math.max(FILTER_REST_HZ, n.filter.frequency.value);
  n.filter.frequency.setValueAtTime(f, now);
  n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, now + introS);
}

/** Back to transparent, quickly. For a pause, a skip mid-outro, or Auto DJ
 *  switched off: the song carries on as it was. */
export function resetSeam(n: TransitionNodes, rampS = 0.25): void {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  hold(n.dry.gain, now);
  hold(n.filter.frequency, now);
  hold(n.send.gain, now);
  n.dry.gain.linearRampToValueAtTime(1, now + rampS);
  n.send.gain.linearRampToValueAtTime(0, now + 0.03);
  n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, now + rampS);
}
