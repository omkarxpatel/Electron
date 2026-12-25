import { MIX_OUTPUT, RAW_OUTPUT, type StemsPlayer } from './stemsPlayer';

/**
 * Where the Stems screen's player sits in the engine's graph, and how it comes
 * out again. While the screen is open the capture goes into the player instead
 * of on into the graph, and the player's first two outputs take its place:
 *
 *   inputGain ─► fullLevel ─► player ─┬─ 0: the stem mix, D late ─► macVolume ─┬─► autoLevel ─► preamp ─► … the sound path
 *                                     │                                        └─► abRaw, the A/B raw branch
 *                                     └─ 1: the raw capture, D late ─┬─► measureTap
 *                                                                    └─► autoLevelCopy ─► preampCopy ─► preEqTap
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
 * The Mac's volume goes around the player, not through it. BlackHole applies
 * it before we capture a sample, so while it rode the capture through the
 * player a volume key was heard D later, 3.5 to 4.5 s. And every Stems visual
 * saw the music turned down by it: they added the volume back, at the moment
 * the change was heard, to everything on screen at once, so 30 s of lanes
 * recorded at the old volume jumped the opposite way to the sound. fullLevel
 * lifts the capture back to full level on its way in, by the same capture
 * compensation the measuring side adds, and macVolume takes it off the stem mix
 * again on its way out. While the volume holds still the two cancel, so the
 * slider is still the user's volume control and still the only one
 * (deviceVolume.ts). Turned down, it is heard straight away. Turned up, it is
 * heard D later, once the audio lifted for the old volume has played, so the
 * sound can never come out louder than the capture itself: see
 * setCaptureCompensation. Everything the player puts out is the music at full
 * level, so the measurement taps take it at unity while wired, visualTap
 * follows macVolume inverted, and nothing drawn from the stems adds anything
 * back.
 *
 * Unwiring puts back exactly the graph it found: no delay may outlive the
 * screen (anti-goal 1).
 */

// ── Wiring ────────────────────────────────────────────────────────────────

/** How long past D a turned-up volume waits, in seconds. The volume may rise
 *  only once everything lifted for the old volume has played, and that ends
 *  after the time the new lift was given, two ways. The lift lands late:
 *  ctx.currentTime trails the audio thread, and a step scheduled at it
 *  landed up to 512 frames, 11 ms, after it, over 400 steps at each of three
 *  callback sizes from 256 to 8192 frames, no later at the larger ones.
 *  Raised that early, what is still under the old lift plays louder than the
 *  volume by the whole move. And the separator smears a level step across
 *  its output: after 50 ms of input lifted 32 dB too far, the stem mix stayed
 *  more than -10 dB off the music for up to 77 ms past the burst, on Apple
 *  Loops through the real model. 0.1 s covers both. What it costs: a
 *  turned-up volume is heard 0.1 s after D, what BlackHole stepped up before
 *  the reading came plays at the new volume and then 0.1 s at the old one,
 *  and a lift that changes with no volume move leaves a dip that long. */
export const RISE_GUARD_S = 0.1;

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
  /** The engine's visualizer tap, at the end of the sound path. While wired
   *  the wiring writes it, as macVolume inverted, so the visuals hold still
   *  while a turned-up volume waits to be heard. */
  visualTap: GainNode;
  /** The capture compensation at wire time, linear: 1 at full Mac volume, 2
   *  where the volume took 6 dB off the capture. measureTap, preEqTap and
   *  visualTap carry it while the screen is closed. */
  captureCompensation: number;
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
  /** A new capture compensation, linear, as the Mac's volume moves: lifts the
   *  capture by it on the way into the player, and takes it off the stem mix
   *  on the way out, at once for a volume turned down and D later for one
   *  turned up. */
  setCaptureCompensation(linear: number): void;
  /** Restores the graph exactly as wireStems found it. Does nothing once the
   *  context is closed. */
  unwire(): void;
}

export function wireStems(nodes: StemsWiringNodes, player: StemsPlayer): StemsWiring {
  const { ctx, inputGain, autoLevel, abRaw, measureTap, preEqTap, preamp, preEqAttached, visualTap } = nodes;
  const node = player.node;
  const delayS = player.delayFrames / player.sampleRate;
  const wiredS = ctx.currentTime;
  // The latest the engine sent, for the taps to go back to at unwire.
  let compensation = nodes.captureCompensation;
  // Every lift fullLevel has applied whose audio may still be in the player,
  // oldest first, each from the context time it was given.
  const lifts = [{ atS: wiredS, linear: compensation }];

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

  // The Mac's volume taken off on the way in and put back on the way out:
  // see the header.
  const fullLevel = ctx.createGain();
  fullLevel.gain.value = compensation;
  const macVolume = ctx.createGain();
  macVolume.gain.value = 1 / compensation;
  fullLevel.connect(node);
  macVolume.connect(autoLevel);
  macVolume.connect(abRaw);

  // The player plays silence for its first D, so it can go in before the live
  // feeds come out without the two ever summing.
  inputGain.connect(fullLevel);
  // Output 0 into macVolume, and on into autoLevel, is also what keeps the
  // player running. Its input batches are counted in render quanta, so
  // process() has to run on every quantum while it is wired, and Web Audio
  // runs a node only while something downstream pulls it. autoLevel reaches
  // the destination through the whole sound path, which useAudioEngine's
  // silentSink holds open even with Live off, and this connection stays until
  // unwire.
  node.connect(macVolume, MIX_OUTPUT);
  node.connect(measureTap, RAW_OUTPUT);
  node.connect(autoLevelCopy, RAW_OUTPUT);
  inputGain.disconnect(autoLevel);
  inputGain.disconnect(abRaw);
  inputGain.disconnect(measureTap);
  // The raw output is at full level already, and compensating it again would
  // add the Mac's volume back twice: 32 dB loud at 50%. Set only now the live capture
  // is off measureTap: a quantum rendered in between would read it at the
  // Mac's volume. Nothing from the player reaches either tap for its first D,
  // so the switch itself is never heard by them.
  holdAt(measureTap.gain, 1, wiredS);
  holdAt(preEqTap.gain, 1, wiredS);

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
    setCaptureCompensation(linear) {
      // Read once, and the lift scheduled first: the lift and its record
      // must name the same time, or the rise is timed from a different
      // frame than the one the lift landed on.
      const now = ctx.currentTime;
      // Steps, not the glide every other gain makes. BlackHole steps the
      // capture from one buffer to the next, and only a step lands on that
      // without leaving a dip the length of the glide.
      holdAt(fullLevel.gain, linear, now);
      compensation = linear;
      lifts.push({ atS: now, linear });
      // A lift is spent once the last of its audio has played: D, and the
      // guard, after the next one took over.
      while (lifts.length > 1 && lifts[1].atS + delayS + RISE_GUARD_S <= now) lifts.shift();
      // The sound takes the quietest volume anything still in the player was
      // lifted for, 1 over the largest lift, so no compensation can make it
      // louder than the capture itself, however wrong or late it is. The
      // compensation arrives over IPC, tens of ms after BlackHole changed the
      // capture, and whatever was captured in between carries the old lift.
      // After a volume turned up, that is the louder capture under the
      // larger lift: over full level by the whole move, about 32 dB for a
      // click across the menu-bar slider. Raised at once, macVolume would play
      // that at the new volume, D later, into a sink deviceVolume holds at
      // 100%. And the compensation can fall with no move at all: a watcher
      // that stops reads as 0 dB, with D of audio lifted for the old volume
      // still in the player. A volume turned down only adds a larger lift, so
      // it is heard now.
      //
      // Steps here too: visualTap has to stay macVolume's exact inverse at
      // every frame, which two glides are not, and a turn-down's step is the
      // one BlackHole made to the capture, heard D sooner.
      const largestFrom = (first: number) => Math.max(...lifts.slice(first).map((l) => l.linear));
      let largest = largestFrom(0);
      holdAt(macVolume.gain, 1 / largest, now);
      holdAt(visualTap.gain, largest, now);
      // Then each spent lift lets go of the volume as the last of its audio
      // plays out.
      for (let i = 1; i < lifts.length; i++) {
        const next = largestFrom(i);
        if (next === largest) continue;
        const atS = lifts[i].atS + delayS + RISE_GUARD_S;
        macVolume.gain.setValueAtTime(1 / next, atS);
        visualTap.gain.setValueAtTime(next, atS);
        largest = next;
      }
    },
    unwire() {
      // A rebuilt graph closes its context before the engine gets here, and a
      // closed context's graph is gone already.
      if (ctx.state === 'closed') return;
      const now = ctx.currentTime;
      // Each call lands on its own and the audio thread can render between
      // two of them. The player's feeds come out first, so a quantum rendered
      // in between can only be short of signal, never carry the stem mix and
      // the live capture at once.
      const wasAttached = attached;
      node.disconnect(macVolume, MIX_OUTPUT);
      macVolume.disconnect(autoLevel);
      macVolume.disconnect(abRaw);
      node.disconnect(measureTap, RAW_OUTPUT);
      node.disconnect(autoLevelCopy, RAW_OUTPUT);
      autoLevelCopy.disconnect(preampCopy);
      setPreEqAttached(false);
      inputGain.disconnect(fullLevel);
      fullLevel.disconnect(node);
      // Back to the compensation in force now, not at the open, and before
      // the live capture reaches them again: its first quantum would
      // otherwise be read at the Mac's volume. visualTap's hold also drops
      // any rise still waiting, which would land on the live capture.
      holdAt(measureTap.gain, compensation, now);
      holdAt(preEqTap.gain, compensation, now);
      holdAt(visualTap.gain, compensation, now);
      inputGain.connect(autoLevel);
      inputGain.connect(abRaw);
      inputGain.connect(measureTap);
      if (wasAttached) preamp.connect(preEqTap);
    },
  };
}

// ── Capture compensation ──────────────────────────────────────────────────

/** The engine's three capture-compensation taps. */
export interface CompensationTaps {
  ctx: BaseAudioContext;
  measureTap: GainNode;
  preEqTap: GainNode;
  visualTap: GainNode;
}

/**
 * Where a new capture compensation goes. With the screen closed the three taps
 * carry it, gliding. Open, the wiring takes all of it: the measurement taps
 * hear the player's output, at full level already, so adding the volume back
 * there too would add it twice, 32 dB loud at 50%, and visualTap follows the
 * volume as the sound plays it, which can be D behind the slider. In here
 * rather than in useAudioEngine so that check:stems runs the engine's own
 * branch.
 */
export function applyCaptureCompensation(
  taps: CompensationTaps,
  wiring: StemsWiring | null,
  linear: number,
  tauS: number,
): void {
  if (wiring) {
    wiring.setCaptureCompensation(linear);
    return;
  }
  const now = taps.ctx.currentTime;
  taps.measureTap.gain.setTargetAtTime(linear, now, tauS);
  taps.preEqTap.gain.setTargetAtTime(linear, now, tauS);
  taps.visualTap.gain.setTargetAtTime(linear, now, tauS);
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

// ── Helpers ───────────────────────────────────────────────────────────────

/** Puts a param at value from atS, the caller's ctx.currentTime, on. Anything
 *  scheduled from then on goes first, so nothing set earlier can take over
 *  again after it. A time in the past lands on the next quantum rendered. */
function holdAt(param: AudioParam, value: number, atS: number): void {
  param.cancelScheduledValues(atS);
  param.setValueAtTime(value, atS);
}
