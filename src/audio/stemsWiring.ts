import { MIX_OUTPUT, RAW_OUTPUT, type StemsPlayer } from './stemsPlayer';

/**
 * Where the Stems screen's player sits in the engine's graph, and how it comes
 * out again. While the screen is open the capture goes into the player instead
 * of on into the graph, and the player's first two outputs take its place:
 *
 *   inputGain ─► player ─┬─ 0: the stem mix, D late ─┬─► autoLevel ─► preamp ─► … the sound path
 *                        │                           └─► abRaw, the A/B raw branch
 *                        └─ 1: the raw capture, D late ─┬─► measureTap
 *                                                       └─► autoLevelCopy ─► preampCopy ─► preEqTap
 *
 * The sound path gets the stem mix, the A/B raw branch included, so a solo
 * survives an A/B toggle. The measurement taps get the raw capture on the same
 * timeline. Measuring the stem mix would record a soloed vocal's loudness, key
 * and AI Enhance curve as the whole track's (anti-goal 6), and measuring the
 * live capture would credit the first D of each song to the one before
 * (anti-goal 2). preEqTap sits behind autoLevel and preamp today, so it hears
 * the raw capture through copies of those two gains, which the engine keeps in
 * step with the real ones. Outputs 2 to 5 are left to the spectrum.
 *
 * Unwiring puts back exactly the graph it found: no delay may outlive the
 * screen (anti-goal 1).
 */

// ── Wiring ────────────────────────────────────────────────────────────────

export interface StemsWiringNodes {
  ctx: BaseAudioContext;
  inputGain: GainNode;
  autoLevel: GainNode;
  abRaw: GainNode;
  measureTap: GainNode;
  preEqTap: GainNode;
  preamp: GainNode;
  /** Whether preamp feeds preEqTap at wire time, which it does while AI Enhance is on. */
  preEqAttached: boolean;
}

export interface StemsWiring {
  /** preEqTap's copies of autoLevel and preamp. While wired, every write to
   *  the real gain has to be written here too, or AI Enhance measures the
   *  track at the gains Stems opened with. */
  autoLevelCopy: GainNode;
  preampCopy: GainNode;
  /** Feeds preEqTap from the copies, or stops. While wired this stands in for
   *  connecting preamp to preEqTap, which now carries the stem mix. */
  setPreEqAttached(on: boolean): void;
  /** Restores the graph exactly as wireStems found it. Does nothing once the
   *  context is closed. */
  unwire(): void;
}

export function wireStems(nodes: StemsWiringNodes, player: StemsPlayer): StemsWiring {
  const { ctx, inputGain, autoLevel, abRaw, measureTap, preEqTap, preamp, preEqAttached } = nodes;
  const node = player.node;

  // preamp carries the stem mix once wired. Left on preEqTap, it would add a
  // soloed part to what AI Enhance measures as the track. Taken off first: of
  // every call here it is the one that trusts a flag, and if preamp is not on
  // preEqTap after all it throws. Last, that throw left the live feeds cut
  // with no wiring to put them back, and the player's dispose then silenced
  // the sound path until a rebuild. First, it leaves the live graph as it
  // found it.
  if (preEqAttached) preamp.disconnect(preEqTap);

  // Started at the live values, and the engine mirrors every write after this.
  const autoLevelCopy = ctx.createGain();
  autoLevelCopy.gain.value = autoLevel.gain.value;
  const preampCopy = ctx.createGain();
  preampCopy.gain.value = preamp.gain.value;
  autoLevelCopy.connect(preampCopy);

  // The player plays silence for its first D, so it can go in before the live
  // feeds come out without the two ever summing.
  inputGain.connect(node);
  // Output 0 into autoLevel is also what keeps the player running. Its input
  // batches are counted in render quanta, so process() has to run on every
  // quantum while it is wired, and Web Audio runs a node only while something
  // downstream pulls it. autoLevel reaches the destination through the whole
  // sound path, which useAudioEngine's silentSink holds open even with Live
  // off, and this connection stays until unwire.
  node.connect(autoLevel, MIX_OUTPUT);
  node.connect(abRaw, MIX_OUTPUT);
  node.connect(measureTap, RAW_OUTPUT);
  node.connect(autoLevelCopy, RAW_OUTPUT);
  inputGain.disconnect(autoLevel);
  inputGain.disconnect(abRaw);
  inputGain.disconnect(measureTap);

  let attached = false;
  const setPreEqAttached = (on: boolean) => {
    if (on === attached) return;
    if (on) preampCopy.connect(preEqTap);
    else preampCopy.disconnect(preEqTap);
    attached = on;
  };
  // The copies take preamp's place on preEqTap, carrying the raw capture.
  if (preEqAttached) setPreEqAttached(true);

  return {
    autoLevelCopy,
    preampCopy,
    setPreEqAttached,
    unwire() {
      // A rebuilt graph closes its context before the engine gets here, and a
      // closed context's graph is gone already.
      if (ctx.state === 'closed') return;
      // Each call lands on its own and the audio thread can render between
      // two of them. The player's feeds come out first, so a quantum rendered
      // in between can only be short of signal, never carry the stem mix and
      // the live capture at once.
      const wasAttached = attached;
      node.disconnect(autoLevel, MIX_OUTPUT);
      node.disconnect(abRaw, MIX_OUTPUT);
      node.disconnect(measureTap, RAW_OUTPUT);
      node.disconnect(autoLevelCopy, RAW_OUTPUT);
      autoLevelCopy.disconnect(preampCopy);
      setPreEqAttached(false);
      inputGain.disconnect(node);
      inputGain.connect(autoLevel);
      inputGain.connect(abRaw);
      inputGain.connect(measureTap);
      if (wasAttached) preamp.connect(preEqTap);
    },
  };
}

// ── Capture probe ─────────────────────────────────────────────────────────

/**
 * A leaf on inputGain for the capture-stall watchdog (useCaptureStall) while
 * Stems is open. The engine's analyser sits behind the player then, so it
 * hears the stem mix D late and under the part gains, and the watchdog went
 * wrong both ways. A capture that wedged into zeros with music playing still
 * read as sound for D, so the watchdog gave up, and the sound went silent
 * behind a screen that said running. A healthy capture read as zeros in a
 * fill, with every part at 0 or late on a cut, so a device change rebuilt the
 * graph and started the fill over.
 *
 * Here it hears the capture as it arrives: wireStems moves only its three
 * named feeds off inputGain, never this one. It misses the capture
 * compensation the analyser carries, which changes no answer: the watchdog
 * tests for exact zeros, and no gain turns zeros into sound or sound into
 * zeros. fftSize is the analyser's, so each probe reads the same window.
 * Nothing downstream pulls it, and nothing has to: Chromium processes an
 * AnalyserNode with no outputs, as it does the engine's analyser.
 */
export function createCaptureProbe(inputGain: GainNode): AnalyserNode {
  const probe = inputGain.context.createAnalyser();
  probe.fftSize = 2048;
  inputGain.connect(probe);
  return probe;
}

// ── Capture compensation ──────────────────────────────────────────────────

/**
 * Applies a capture compensation change to the measurement taps, as the glide
 * the closed screen has always made: a volume key sends a burst of small
 * steps, and the visuals should glide through them. tauS is its time
 * constant, the engine's PARAM_RAMP, passed in because importing it would
 * make this module depend on the hook that uses it.
 *
 * While Stems is open (delayS is D) the taps hear audio captured D ago, under
 * the slider as it was then, so the glide starts D later. Started at once, a
 * slider move would put a D-long step into the loudness reading. With delayS
 * null the screen is closed: changes still pending are dropped, so none
 * outlives the screen (anti-goal 1), and the glide starts now. The cancel runs
 * from now, not from 0, so only what is still pending goes: a glide already
 * under way keeps going, and with nothing pending this is exactly the closed
 * screen's glide.
 */
export function scheduleCompensation(
  params: readonly AudioParam[],
  linear: number,
  ctx: BaseAudioContext,
  delayS: number | null,
  tauS: number,
): void {
  for (const param of params) {
    if (delayS !== null) {
      param.setTargetAtTime(linear, ctx.currentTime + delayS, tauS);
    } else {
      param.cancelScheduledValues(ctx.currentTime);
      param.setTargetAtTime(linear, ctx.currentTime, tauS);
    }
  }
}
