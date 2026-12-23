/**
 * The transition stage's automation: what each transition does to the
 * outgoing song, and how the incoming one comes back in.
 *
 * `createTransitionStage` builds it; `useAudioEngine` puts it between the
 * A/B switch and the limiter, and `check:loudness-tap` renders the same
 * builder rather than a copy of it:
 *
 *   A/B sum → input → isolator → isoSum ─┬─→ dry → filter (high-pass) ─┬─→ output → limiter
 *                                         └─→ send → pre → delay ⟲ feedback ┘
 *                                                              └─→ echoTap (analyser, a leaf)
 *
 *   isolator:
 *     input ─┬─ LP(250)·LP(250) ─ AP(2500) ─ kills.low ──────────────┐
 *            └─ HP(250)·HP(250) ─┬─ LP(2500)·LP(2500) ─ kills.mid ───┤→ isoSum
 *                                └─ HP(2500)·HP(2500) ─ kills.high ──┘
 *
 * Each pair of Butterworth stages is a Linkwitz-Riley 4, and LR4 low-pass
 * plus high-pass sums to a second-order all-pass. The all-pass on the low
 * band gives it the phase the 2500 Hz split adds to the other two, so with
 * every kill open the three bands sum to AP(250)·AP(2500): flat magnitude.
 *
 * At rest the stage is transparent: every kill at 1, dry at 1, the high-pass
 * at 5 Hz, the send closed so nothing reaches the delay. Downstream of every measurement
 * tap, so a fade or an echo is never folded into what the app has learned
 * about a song; upstream of the limiter, so an echo stacking on the last
 * bar cannot push the output past full scale, and upstream of the meters
 * and visuals, so they show the transition you hear.
 */

import {
  AFTER_HOLD_S,
  ECHO_DELAY_MAX_S,
  ECHO_FEEDBACK,
  ECHO_PAD_SEND,
  ECHO_SEND_CLOSE_S,
  ECHO_SEND_OPEN,
  equalPowerAt,
  FILTER_DRY_FLOOR,
  FILTER_PAD_SWEEP_BEATS,
  FILTER_PAD_SWEEP_FALLBACK_S,
  FILTER_REST_HZ,
  FILTER_SWEPT_HZ,
  INTRO_GAP_S,
  ISOLATOR_HIGH_HZ,
  ISOLATOR_LOW_HZ,
  KILL_RAMP_S,
  type IntroFrom,
  type KillBand,
  type SeamLane,
  type SeamPlan,
} from './transitions';

export interface TransitionNodes {
  /** One gain per isolator band, 1 at rest and 0 while killed. */
  kills: Record<KillBand, GainNode>;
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
  // Q is in dB on low-pass and high-pass, and linear only on the all-pass.
  // Q.value = Math.SQRT1_2 on an LP/HP stage is +0.7 dB of resonance, not
  // Butterworth: the LR4 pairs then sum with +7.5 dB of ripple at each
  // crossover (measured: +7.47 dB at 250 Hz, +7.53 at 2500) and the stage
  // is no longer transparent at rest. -3.0103 dB is a true Butterworth.
  const butterworthDb = 20 * Math.log10(Math.SQRT1_2);
  const input = ctx.createGain();
  const output = ctx.createGain();
  const isoSum = ctx.createGain();
  const dry = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = FILTER_REST_HZ;
  // Butterworth too: at SQRT1_2 the 5 Hz stage's +0.7 dB resonance leaves
  // +0.3 dB at 20 Hz, outside the isolator's flat-within-0.1 dB at rest.
  filter.Q.value = butterworthDb;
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

  const isoNodes: AudioNode[] = [];
  const biquad = (type: BiquadFilterType, hz: number): BiquadFilterNode => {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = hz;
    b.Q.value = type === 'allpass' ? Math.SQRT1_2 : butterworthDb;
    isoNodes.push(b);
    return b;
  };
  const chain = (from: AudioNode, ...to: AudioNode[]): AudioNode => to.reduce((a, b) => (a.connect(b), b), from);
  const kills: Record<KillBand, GainNode> = { low: ctx.createGain(), mid: ctx.createGain(), high: ctx.createGain() };

  chain(input, biquad('lowpass', ISOLATOR_LOW_HZ), biquad('lowpass', ISOLATOR_LOW_HZ),
    biquad('allpass', ISOLATOR_HIGH_HZ), kills.low, isoSum);
  const upper = chain(input, biquad('highpass', ISOLATOR_LOW_HZ), biquad('highpass', ISOLATOR_LOW_HZ));
  chain(upper, biquad('lowpass', ISOLATOR_HIGH_HZ), biquad('lowpass', ISOLATOR_HIGH_HZ), kills.mid, isoSum);
  chain(upper, biquad('highpass', ISOLATOR_HIGH_HZ), biquad('highpass', ISOLATOR_HIGH_HZ), kills.high, isoSum);

  isoSum.connect(dry);
  isoSum.connect(send);
  dry.connect(filter);
  filter.connect(output);
  send.connect(pre);
  pre.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(output);
  delay.connect(echoTap);

  const all = [input, output, isoSum, ...isoNodes, kills.low, kills.mid, kills.high, dry, filter, send, pre, delay, feedback, echoTap];
  return {
    input,
    output,
    nodes: { kills, dry, filter, send, pre, delay, feedback, echoTap },
    disconnect: () => all.forEach((n) => n.disconnect()),
  };
}

/** Samples in each gain curve. Plenty for a few seconds of ramp. */
const CURVE_POINTS = 64;

/** Sampled from `equalPowerAt`, the same function the Mix deck draws with,
 *  so the scheduled and the drawn shapes cannot disagree. */
function curve(from: number, to: number, shape: 'out' | 'in'): Float32Array {
  const c = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) c[i] = equalPowerAt(from, to, shape, i / (CURVE_POINTS - 1));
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

export interface SeamOptions {
  /** Lanes the seam leaves alone: neither held nor scheduled, because a
   *  hand-held pad owns them. 'volume' is the dry gain and is never skipped. */
  skip?: ReadonlySet<SeamLane>;
  /** False schedules only the outgoing half. Defaults to true. */
  intro?: boolean;
}

/**
 * Schedule the outgoing half, ending at `switchAt` (AudioContext seconds),
 * and the incoming half straight after it.
 *
 * Both halves are scheduled at once, against the predicted switch. Waiting
 * for the poll to report the new song would leave it playing at the
 * outgoing song's faded level for up to a poll and a half. If the song does
 * change before the prediction, `startIntroNow` pulls the second half in.
 *
 * `intro: false` is for a hand-made outro (Mix now) whose incoming half
 * `startIntroNow` brings in later. The echo send still closes at the switch
 * in that case: left open, the old song would keep feeding the delay while
 * the dry gain sits at 0, and the gap would be a growing echo, not silence.
 */
export function scheduleSeam(n: TransitionNodes, plan: SeamPlan, switchAt: number, opts: SeamOptions = {}): void {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  const outroS = plan.outroMs / 1000;
  const introS = plan.introMs / 1000;
  const intro = opts.intro ?? true;
  const skipFilter = opts.skip?.has('filter') ?? false;
  const skipEcho = opts.skip?.has('echo') ?? false;
  const start = Math.max(now + AFTER_HOLD_S, switchAt - outroS);
  const outLen = Math.max(0.05, switchAt - start);

  hold(n.dry.gain, now);
  if (!skipFilter) hold(n.filter.frequency, now);
  if (!skipEcho) hold(n.send.gain, now);

  const dryEnd = plan.style === 'filter' ? FILTER_DRY_FLOOR : 0;
  n.dry.gain.setValueCurveAtTime(curve(1, dryEnd, 'out'), start, outLen);
  if (intro) n.dry.gain.setValueCurveAtTime(curve(dryEnd, 1, 'in'), switchAt + INTRO_GAP_S, introS);

  switch (plan.style) {
    case 'fade':
      break;
    case 'filter': {
      if (skipFilter) break;
      // The sweep is exponential because pitch is: a linear ramp would spend
      // most of its time above 600 Hz and sound like it jumped at the end.
      n.filter.frequency.setValueAtTime(FILTER_REST_HZ, start);
      n.filter.frequency.exponentialRampToValueAtTime(FILTER_SWEPT_HZ, switchAt);
      if (intro) n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, switchAt + introS);
      break;
    }
    case 'echo': {
      if (skipEcho) break;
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
      n.send.gain.linearRampToValueAtTime(ECHO_SEND_OPEN, sendFull);
      n.send.gain.setValueAtTime(ECHO_SEND_OPEN, switchAt);
      // Closed over 30 ms rather than instantly: a hard edge going into the
      // delay line would click, and then click again on every repeat.
      n.send.gain.linearRampToValueAtTime(0, switchAt + ECHO_SEND_CLOSE_S);
      break;
    }
  }
}

/**
 * The incoming song arrived before the predicted switch: bring it in now,
 * from wherever the outro had got to. Also closes the echo send, or the new
 * song's first beats would go into the tail of the old one.
 *
 * Returns what it started from, so the handover view draws the intro the
 * stage plays (`seamLanesAt`'s `introFrom`) rather than the plan's, which
 * starts at the outro's floor and is wrong for any intro begun mid-outro. A
 * skipped filter lane reports its live cutoff; the view draws a hand lane
 * from the live value anyway.
 */
export function startIntroNow(n: TransitionNodes, plan: SeamPlan, skip?: ReadonlySet<SeamLane>): IntroFrom {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  const introS = plan.introMs / 1000;
  const fromGain = n.dry.gain.value;
  hold(n.dry.gain, now);
  n.dry.gain.setValueCurveAtTime(curve(fromGain, 1, 'in'), now + AFTER_HOLD_S, introS);
  // The whole of each lane, the .value read included, sits inside its guard:
  // a skipped lane that was only held would still be rescheduled.
  if (!skip?.has('echo')) {
    hold(n.send.gain, now);
    n.send.gain.linearRampToValueAtTime(0, now + ECHO_SEND_CLOSE_S);
  }
  // Left alone when skipped, and reported as it stands.
  let cutoffHz = n.filter.frequency.value;
  if (!skip?.has('filter')) {
    hold(n.filter.frequency, now);
    const f = Math.max(FILTER_REST_HZ, n.filter.frequency.value);
    n.filter.frequency.setValueAtTime(f, now);
    n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, now + introS);
    cutoffHz = f;
  }
  return { dry: fromGain, cutoffHz };
}

/** Back to transparent, quickly. For a pause, a skip mid-outro, or Auto DJ
 *  switched off: the song carries on as it was. */
export function resetSeam(n: TransitionNodes, rampS = 0.25, skip?: ReadonlySet<SeamLane>): void {
  const ctx = n.dry.context;
  const now = ctx.currentTime;
  hold(n.dry.gain, now);
  n.dry.gain.linearRampToValueAtTime(1, now + rampS);
  if (!skip?.has('echo')) {
    hold(n.send.gain, now);
    n.send.gain.linearRampToValueAtTime(0, now + ECHO_SEND_CLOSE_S);
  }
  if (!skip?.has('filter')) {
    hold(n.filter.frequency, now);
    n.filter.frequency.exponentialRampToValueAtTime(FILTER_REST_HZ, now + rampS);
  }
}

// ── Hand controls ────────────────────────────────────────────────────

/** Kill or restore one isolator band. */
export function setKill(n: TransitionNodes, band: KillBand, on: boolean): void {
  const g = n.kills[band].gain;
  const now = n.dry.context.currentTime;
  hold(g, now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(on ? 0 : 1, now + KILL_RAMP_S);
}

/**
 * Bring a killed band back at `at` (AudioContext seconds), when an intro the
 * AI has scheduled brings the next song in. Kills belong to the song, and
 * released only when the poll saw the new one, the song came in with the
 * band missing and got it back up to a poll later, 10 s with the window
 * covered, somewhere in its first phrase.
 *
 * Appended after the kill's own ramp rather than held at now: a hold landing
 * inside that 10 ms ramp would leave the band half-killed until `at`. So
 * `at` must be past `now + KILL_RAMP_S`. A later `setKill` on the band holds
 * at its own time and drops this, which is how the user letting go first, or
 * the seam being pulled, takes it back.
 */
export function scheduleKillReturn(n: TransitionNodes, band: KillBand, at: number): void {
  const g = n.kills[band].gain;
  g.setValueAtTime(0, at);
  g.linearRampToValueAtTime(1, at + KILL_RAMP_S);
}

function padSweepS(bpm: number | null): number {
  return bpm && bpm > 0 ? (FILTER_PAD_SWEEP_BEATS * 60) / bpm : FILTER_PAD_SWEEP_FALLBACK_S;
}

/** Sweep the high-pass up while the pad is held. */
export function filterPadDown(n: TransitionNodes, bpm: number | null): void {
  const f = n.filter.frequency;
  const now = n.dry.context.currentTime;
  hold(f, now);
  // An explicit start event: an exponential ramp's start must be non-zero
  // and known, and relying on the implicit one is how startIntroNow's own
  // ramp was written before it learned better.
  f.setValueAtTime(Math.max(FILTER_REST_HZ, f.value), now);
  f.exponentialRampToValueAtTime(FILTER_SWEPT_HZ, now + padSweepS(bpm));
}

/** Release: back to rest from wherever a half-finished sweep had got to. */
export function filterPadUp(n: TransitionNodes, bpm: number | null): void {
  const f = n.filter.frequency;
  const now = n.dry.context.currentTime;
  hold(f, now);
  f.setValueAtTime(Math.max(FILTER_REST_HZ, f.value), now);
  f.exponentialRampToValueAtTime(FILTER_REST_HZ, now + padSweepS(bpm));
}

/** Open the echo send. The tempo is read once, at the press: moving
 *  delayTime under a ringing tail would bend its pitch. */
export function echoPadDown(n: TransitionNodes, bpm: number): void {
  // Guarded as planSeam is: a NaN delayTime throws inside a click handler,
  // and a negative tempo would give a 2.7 ms comb rather than an echo.
  if (!(bpm > 0) || !Number.isFinite(bpm)) return;
  const now = n.dry.context.currentTime;
  const q = LOOP_LATENCY_FRAMES / n.dry.context.sampleRate;
  const beatS = 60 / bpm;
  n.delay.delayTime.setValueAtTime(Math.max(q, Math.min(ECHO_DELAY_MAX_S, beatS) - q), now);
  n.feedback.gain.setValueAtTime(ECHO_FEEDBACK, now);
  hold(n.send.gain, now);
  n.send.gain.setValueAtTime(n.send.gain.value, now);
  // Same 30 ms edge as the close, for the same click reason.
  n.send.gain.linearRampToValueAtTime(ECHO_PAD_SEND, now + ECHO_SEND_CLOSE_S);
}

/** Close the send and leave the feedback up, so the tail rings out. */
export function echoPadUp(n: TransitionNodes): void {
  const now = n.dry.context.currentTime;
  hold(n.send.gain, now);
  n.send.gain.setValueAtTime(n.send.gain.value, now);
  n.send.gain.linearRampToValueAtTime(0, now + ECHO_SEND_CLOSE_S);
}
