import { useCallback, useEffect, useRef, useState } from 'react';
import { readLearnMuteFlag } from '../state/learnMute';
import type { EQState } from '../state/eq';
import { frequenciesFor, qFor } from '../state/eq';
import type { EnhancerState } from '../state/enhancer';
import type { EffectsState } from '../state/effects';
import { buildEffectsChain, type EffectsChain } from './effectsGraph';
import type { AiEffectTargets } from './useAiEnhancer';
import { createLoudnessTap, type LoudnessTap } from './loudnessTap';
import { createOnsetTap, type OnsetTap } from './onsetTap';
import { buildBandCoefs, logSpacedFrequencies, responseCurveDb } from './biquadResponse';
import { useDeviceReturn } from './useDeviceReturn';
import { createTransitionStage, type TransitionNodes, type TransitionStage } from '../dj/seam';
import { createStemsPlayer, type StemsPlayer } from './stemsPlayer';
import { delayFrames } from './stemsTiming';
import { applyCaptureCompensation, createCaptureProbe, wireStems, type StemsWiring } from './stemsWiring';

/** The Stems screen's player as the engine holds it: wired in and ready, or
 *  what the screen should say instead. See `stemsDelayS`. */
export type StemsPlayerState =
  | { kind: 'none' }
  | { kind: 'ready'; player: StemsPlayer }
  | { kind: 'failed'; message: string };

interface AudioEngineState {
  analyser: AnalyserNode | null;
  /** The capture as it arrives, upstream of the Stems player, for the
   *  capture-stall watchdog while Stems is open. See createCaptureProbe. */
  captureProbe: AnalyserNode | null;
  analyserL: AnalyserNode | null;
  analyserR: AnalyserNode | null;
  /** Per-channel analysers for the visualizer's stereo styles. Unlike
   *  analyserL/R, which the output meter reads, these carry the capture
   *  compensation — see `captureCompensationDb`. */
  visualAnalyserL: AnalyserNode | null;
  visualAnalyserR: AnalyserNode | null;
  /** Stereo analysers tapped BEFORE the EQ filters. Used by the AI enhancer
   *  so its analysis isn't a closed feedback loop with its own corrections.
   *  Fed through preEqTap, so they carry the capture compensation too. */
  preEqAnalyserL: AnalyserNode | null;
  preEqAnalyserR: AnalyserNode | null;
  /** Pre-EQ mono analyser at a much larger FFT, for chroma. A semitone at
   *  130 Hz is 7.7 Hz wide; the 1024-point analysers above give 47 Hz bins
   *  and cannot resolve one below roughly 800 Hz, which is most of where
   *  the harmony lives. Attached and detached with the pre-EQ group. */
  chromaAnalyser: AnalyserNode | null;
  /** Peak catcher node, exposed so the UI can read live gain reduction
   *  (`.reduction`) without reaching into the graph. */
  limiter: DynamicsCompressorNode | null;
  /** Headroom the auto-trim is currently giving back, in dB (>= 0). Surfaced
   *  so the Enhancer can show that a boost moved tone, not level. */
  autoTrimDb: number;
  /** BS.1770 tap on the raw input, or null where AudioWorklet is
   *  unavailable. A ref rather than state: it is read on the enhancer's
   *  10 Hz tick and must not change identity or force a render. */
  loudnessTapRef: { current: LoudnessTap | null };
  /** Onset envelope tap for tempo, or null where AudioWorklet is
   *  unavailable. A ref for the same reason as the loudness tap. */
  onsetTapRef: { current: OnsetTap | null };
  /** Ducks the music under the DJ's commentary, and the node the commentary
   *  is played into. Refs rather than state: they are driven from a speech
   *  callback, not from a render. */
  duckGainRef: { current: GainNode | null };
  voiceGainRef: { current: GainNode | null };
  /** The Auto DJ transition stage — see src/dj/seam.ts. A ref for the same
   *  reason as the duck: driven from a timer, never from a render. */
  transitionRef: { current: TransitionNodes | null };
  /** Mutes the app's own output for a learning run, after every measurement
   *  tap. Never touches masterGain, the user's volume. */
  setLearnMuted: (muted: boolean) => void;
  stemsPlayerState: StemsPlayerState;
  error: string | null;
  status: 'Idle' | 'Connecting' | 'Listening' | 'Error';
}

/** One object, so going back to `none` when nothing is open changes no state
 *  and re-runs nothing keyed on it. */
const STEMS_NONE: StemsPlayerState = { kind: 'none' };

const PARAM_RAMP = 0.02; // 20 ms smoothing on parameter changes — avoids zipper noise
/** Time constant of the learning mute's ramp: within 1% of its target in
 *  about a quarter of a second. Stepped, the gain would click. */
const LEARN_MUTE_TAU_S = 0.05;
/** Time constant of the level-match ramp. The Stems wiring's copy of
 *  autoLevel ramps with it too: on another, the two drift apart mid-ramp. */
const AUTO_LEVEL_TAU_S = 0.12;

/** Prefix on the error a failed setSinkId leaves, so the re-apply on device
 *  return can clear its own message without clearing anyone else's. */
const SINK_ERROR_PREFIX = 'Could not switch output device: ';

/**
 * Build and manage the audio graph:
 *
 *   [device input] → MediaStreamSource
 *                       │
 *                       ▼
 *                  PreampGain
 *                       │
 *           ┌───────────┴────────────────┐
 *           ▼ EQ band 0 .. N-1 (biquads) │  ← rebuilt when bandCount changes
 *                       │                │
 *                       ▼                │
 *           ┌──────────────────┐         │
 *           │ Enhancer:        │         │
 *           │  Bass shelf      │         │
 *           │  Treble shelf    │         │
 *           │  Loudness comp   │         │
 *           │  Makeup gain     │         │
 *           └──────────────────┘         │
 *                       │                │
 *                       ▼                │
 *                   AnalyserNode  ──► (visualizer reads here)
 *                       │
 *                       ▼
 *        ctx.destination  (only when `playthrough` is true)
 *
 * The chain is rebuilt when `deviceId` or `bandCount` change (graph-shape
 * level changes). Slider/preset moves apply through `setTargetAtTime` so
 * they don't click and don't rebuild anything.
 */
type AudioContextWithSink = AudioContext & {
  setSinkId?: (sinkId: string | { type: 'none' }) => Promise<void>;
};

export function useAudioEngine(
  stream: MediaStream | null,
  eqState: EQState,
  enhancerState: EnhancerState,
  effectsState: EffectsState,
  playthrough: boolean,
  outputDeviceId: string | null,
  /** Optional AI Enhancer per-band delta (length === eqState.bandCount).
   *  Added on top of the user's baseline band values when applying gains. */
  aiDeltaRef: { current: number[] } | null = null,
  aiEnabled = false,
  aiSetTargetTau: number = PARAM_RAMP,
  /** Optional AI Enhancer effect targets. When `active`, these override the
   *  user's width / exciter values on the rack — the user's stored state is
   *  left untouched so switching AI effects off restores it exactly. */
  aiEffectsRef: { current: AiEffectTargets } | null = null,
  /** Level-match trim for the current track, in dB. Sits between the input
   *  and the preamp, downstream of the loudness tap that produced it — see
   *  the wiring comment. 0 disables it. */
  autoLevelDb = 0,
  /** Input compensation gain in dB, applied right after the MediaStreamSource
   *  (before the preamp / EQ / analysers). Used to lift quiet virtual inputs
   *  like BlackHole back to parity with direct system audio. Default 0 dB. */
  inputCompensationDb = 0,
  /** How far the macOS volume slider has turned a loopback input down before
   *  we capture it, in dB (>= 0). Added back on the measuring side only: the
   *  visual analysers, the loudness and onset taps, and the AI enhancer's
   *  pre-EQ and chroma analysers. The sound never gets
   *  it, because that slider is the user's volume control. See
   *  electron/captureVolume.ts. While Stems is open the player gets it on
   *  the way in and gives it back on the way out, which nets to nothing and
   *  makes the slider heard at once instead of D later when it goes down:
   *  see stemsWiring.ts. */
  captureCompensationDb = 0,
  /** D in seconds while the Stems screen is open, null while it is closed.
   *  Non-null puts the stems player between the capture and the graph: see
   *  stemsWiring.ts. D is fixed for a session, so a new value is a new
   *  player. */
  stemsDelayS: number | null = null,
): AudioEngineState {
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [captureProbe, setCaptureProbe] = useState<AnalyserNode | null>(null);
  const [analyserL, setAnalyserL] = useState<AnalyserNode | null>(null);
  const [analyserR, setAnalyserR] = useState<AnalyserNode | null>(null);
  const [visualAnalyserL, setVisualAnalyserL] = useState<AnalyserNode | null>(null);
  const [visualAnalyserR, setVisualAnalyserR] = useState<AnalyserNode | null>(null);
  const [preEqAnalyserL, setPreEqAnalyserL] = useState<AnalyserNode | null>(null);
  const [preEqAnalyserR, setPreEqAnalyserR] = useState<AnalyserNode | null>(null);
  const [chromaAnalyser, setChromaAnalyser] = useState<AnalyserNode | null>(null);
  const chromaAnalyserRef = useRef<AnalyserNode | null>(null);
  const [limiter, setLimiter] = useState<DynamicsCompressorNode | null>(null);
  const [autoTrimDb, setAutoTrimDb] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AudioEngineState['status']>('Idle');
  const [stemsPlayerState, setStemsPlayerState] = useState<StemsPlayerState>(STEMS_NONE);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const inputGainRef = useRef<GainNode | null>(null);
  const preampRef = useRef<GainNode | null>(null);
  const autoLevelRef = useRef<GainNode | null>(null);
  const filtersRef = useRef<BiquadFilterNode[]>([]);
  const bassShelfRef = useRef<BiquadFilterNode | null>(null);
  const midPeakRef = useRef<BiquadFilterNode | null>(null);
  const trebleShelfRef = useRef<BiquadFilterNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  /** Silences a learning run. After masterGain and every measurement tap, and
   *  not masterGain itself, which is the user's volume and which a crash
   *  mid-run would leave at zero. */
  const learnMuteGainRef = useRef<GainNode | null>(null);
  /** Gain-0 tap to ctx.destination. Exists only to keep the graph in the
   *  pulled set when Live is off — see where it is built. */
  const silentSinkRef = useRef<GainNode | null>(null);
  /** Attenuates the music under the DJ's commentary. Separate from
   *  masterGain on purpose — see the wiring comment. */
  const duckGainRef = useRef<GainNode | null>(null);
  /** Where the rendered commentary is played into the graph. */
  const voiceGainRef = useRef<GainNode | null>(null);
  /** Auto DJ's fade / filter / echo, between the A/B switch and the limiter. */
  const transitionRef = useRef<TransitionNodes | null>(null);
  const transitionStageRef = useRef<TransitionStage | null>(null);
  /** Peak catcher sitting BEFORE masterGain (see the wiring comment below).
   *  Scope is stage-overflow only: preamp + EQ + enhancer can stack +30 dB
   *  cumulative, and this keeps that from hard-clipping. It deliberately does
   *  NOT protect against the user's volume knob, which is downstream and is a
   *  literal multiplier by design.
   *
   *  Corollary, and the reason this note is emphatic: any gain applied
   *  UPSTREAM of this node is subject to being clawed back. At threshold -1
   *  dBFS / ratio 20, loud material keeps ~5 % of whatever you add here. Do
   *  not put loudness compensation before this node — it will behave as a
   *  compressor, not as gain. That bug shipped once already. */
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const splitterRef = useRef<ChannelSplitterNode | null>(null);
  const analyserLRef = useRef<AnalyserNode | null>(null);
  const analyserRRef = useRef<AnalyserNode | null>(null);
  /** The capture compensation's two taps: one ahead of the loudness and
   *  onset worklets, one ahead of the visual analysers. Neither has a path
   *  to the destination. */
  const measureTapRef = useRef<GainNode | null>(null);
  const visualTapRef = useRef<GainNode | null>(null);
  /** The third compensation tap, ahead of the AI enhancer's pre-EQ group.
   *  Missed when the other two went in (v1.4.31): the enhancer gates bands
   *  on absolute dBFS, so below full Mac volume the quiet upper bands fell
   *  out of its mean, the exciter's sub reading collapsed to 0 % from about
   *  -12 dB, fewer bands were corrected, and quiet songs never committed a
   *  tone profile. Measured offline on Apple Loops mixes at -14 LUFS. */
  const preEqTapRef = useRef<GainNode | null>(null);
  const visualSplitterRef = useRef<ChannelSplitterNode | null>(null);
  const visualAnalyserLRef = useRef<AnalyserNode | null>(null);
  const visualAnalyserRRef = useRef<AnalyserNode | null>(null);
  const captureCompensationDbRef = useRef(captureCompensationDb);
  captureCompensationDbRef.current = captureCompensationDb;
  const preEqAnalyserLRef = useRef<AnalyserNode | null>(null);
  const preEqAnalyserRRef = useRef<AnalyserNode | null>(null);
  /** Whether the pre-EQ analyser branch is currently fed by the preamp.
   *  Detached when AI is off so the analyser nodes idle (no FFT overhead). */
  const preEqAttachedRef = useRef(false);
  /** Live mirror of aiEnabled so the graph-build effect can read it without
   *  taking it as a dep (which would force a rebuild every toggle). */
  const autoLevelDbRef = useRef(autoLevelDb);
  autoLevelDbRef.current = autoLevelDb;
  const aiEnabledRef = useRef(aiEnabled);
  aiEnabledRef.current = aiEnabled;
  const destinationConnectedRef = useRef(false);

  // Keep refs to the latest state so the graph-build effect can apply current
  // params on rebuild without becoming dependent on them.
  const eqStateRef = useRef(eqState);
  eqStateRef.current = eqState;
  // Read at graph-build time only. Keeping effects out of the build effect's
  // deps is deliberate: a width tweak must not tear down and rebuild the
  // whole AudioContext.
  const effectsStateRef = useRef(effectsState);
  effectsStateRef.current = effectsState;
  const effectsChainRef = useRef<EffectsChain | null>(null);
  /** BS.1770 tap on the raw input. Null when AudioWorklet is unavailable or
   *  the module failed to load — every caller treats that as "no loudness
   *  data" rather than an error. */
  const loudnessTapRef = useRef<LoudnessTap | null>(null);
  /** Onset envelope for tempo, on the same raw-input tap point. */
  const onsetTapRef = useRef<OnsetTap | null>(null);
  /** A/B compare taps. `abProcessed` carries the full chain, `abRaw` carries
   *  the untouched input; exactly one is open at a time. */
  const abProcessedRef = useRef<GainNode | null>(null);
  const abRawRef = useRef<GainNode | null>(null);
  /** The stems player's wiring while the Stems screen is open. Every write to
   *  autoLevel or preamp goes to its copies too: see stemsWiring.ts. */
  const stemsWiringRef = useRef<StemsWiring | null>(null);
  /** Numbers each player's timeline, so stems cut for an earlier one are dropped. */
  const stemsGenerationRef = useRef(0);
  const enhancerStateRef = useRef(enhancerState);
  enhancerStateRef.current = enhancerState;

  /* ─────────────────────────────────────────────────────────────
     Build / tear down the audio graph.
     Re-runs when `deviceId` OR `bandCount` changes (graph shape).
     ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!stream) {
      setAnalyser(null);
      setCaptureProbe(null);
      setAnalyserL(null);
      setAnalyserR(null);
      setVisualAnalyserL(null);
      setVisualAnalyserR(null);
      setPreEqAnalyserL(null);
      setPreEqAnalyserR(null);
      setStatus('Idle');
      return;
    }

    let cancelled = false;
    setStatus('Connecting');
    setError(null);

    (async () => {
      try {
        if (cancelled) return;

        const ctx = new AudioContext({ latencyHint: 'interactive' });
        const source = ctx.createMediaStreamSource(stream);
        // Input compensation lifts quiet virtual inputs (e.g., BlackHole) up
        // to direct-system-audio parity BEFORE anything downstream sees them.
        // Initialized to current compensation value; updated via the effect
        // below as the user switches between input devices.
        const inputGain = ctx.createGain();
        inputGain.gain.value = Math.pow(10, inputCompensationDb / 20);
        /* Capture compensation. The macOS slider attenuates a loopback like
         * BlackHole before we ever see it, 32 dB at 50%, so every visual and
         * measurement used to shrink with the volume, and the loudness tap
         * recorded the slider rather than the track. These three taps add the
         * slider back for the measuring side. None has a path to the
         * destination, so the sound still follows the slider. */
        const captureCompensation = Math.pow(10, captureCompensationDbRef.current / 20);
        const measureTap = ctx.createGain();
        measureTap.gain.value = captureCompensation;
        const visualTap = ctx.createGain();
        visualTap.gain.value = captureCompensation;
        const preEqTap = ctx.createGain();
        preEqTap.gain.value = captureCompensation;
        const preamp = ctx.createGain();
        preamp.gain.value = 1;

        const eqSnapshot = eqStateRef.current;
        const freqs = frequenciesFor(eqSnapshot.bandCount);
        const Q = qFor(eqSnapshot.bandCount);

        // Build the EQ filters dynamically based on current bandCount.
        const filters: BiquadFilterNode[] = [];
        for (let i = 0; i < freqs.length; i++) {
          const f = ctx.createBiquadFilter();
          f.frequency.value = freqs[i];
          if (i === 0) f.type = 'lowshelf';
          else if (i === freqs.length - 1) f.type = 'highshelf';
          else f.type = 'peaking';
          f.Q.value = Q;
          f.gain.value = 0;
          filters.push(f);
        }

        // Enhancer nodes — always present, set to neutral by default.
        const bassShelf = ctx.createBiquadFilter();
        bassShelf.type = 'lowshelf';
        bassShelf.frequency.value = 80;
        bassShelf.gain.value = 0;

        const midPeak = ctx.createBiquadFilter();
        midPeak.type = 'peaking';
        midPeak.frequency.value = 1000;
        midPeak.Q.value = 1;
        midPeak.gain.value = 0;

        const trebleShelf = ctx.createBiquadFilter();
        trebleShelf.type = 'highshelf';
        trebleShelf.frequency.value = 10000;
        trebleShelf.gain.value = 0;

        const panner = ctx.createStereoPanner();
        panner.pan.value = 0;

        const masterGain = ctx.createGain();
        masterGain.gain.value = 1;

        const learnMuteGain = ctx.createGain();
        // Born closed when a run was in progress: a relaunch after a mid-run
        // death would otherwise leak music until the App effect's ramp lands.
        learnMuteGain.gain.value = readLearnMuteFlag() ? 0 : 1;

        /* Keeps the graph being processed when Live is off.
         *
         * Web Audio only processes a node that has a path to the destination.
         * Blink makes one exception — an AnalyserNode with NO output
         * connections is added to its automatic-pull list — and that
         * exception is what used to carry this graph: `analyserL`/`analyserR`
         * are leaves, so they kept the splitter, the limiter and everything
         * upstream alive, including the loudness and onset worklets.
         *
         * The main `analyser` was NOT a leaf. It fed duckGain, which
         * disqualified it, so its only route was masterGain -> destination —
         * connected only when `playthrough` is on. With Live off, which is
         * the stored default for a fresh install, it was never processed:
         * every byte read back as the 128 midpoint, so the visualizer drew a
         * flat line, the EQ halo never filled and the output meters sat at
         * nothing. scripts/capture.mjs has been forcing `av.eq.playthrough`
         * to 'true' since it was written precisely because of this.
         *
         * So: a gain of 0, wired to the destination once and never touched.
         * It makes the pull path unconditional while contributing silence.
         *
         * Deliberately a separate node rather than leaving masterGain
         * connected and gating audibility with `masterGain.gain`. That would
         * put an AUDIBLE path behind a float, and with system output routed
         * to BlackHole, a bug that leaves it non-zero is a feedback loop. A
         * node whose gain is never modulated cannot do that.
         *
         * The analyser has since moved off the sound path, onto visualTap,
         * where it is a leaf and auto-pulled on its own. The sink stays as the
         * guarantee that doesn't depend on any one node's connections.
         */
        const silentSink = ctx.createGain();
        silentSink.gain.value = 0;

        /* Commentary ducking, and the voice it ducks for.
         *
         * `duckGain` attenuates the music while the DJ is talking; `voiceGain`
         * carries the speech. Both sum into masterGain, so the user's volume
         * still scales the pair of them together — which is what a master
         * volume should do.
         *
         * Not at masterGain, deliberately. That is the user's knob and a
         * literal multiplier by design, and moving it from underneath them
         * would make the label a lie — the same rule the level matcher
         * follows. And not anywhere upstream of the taps either: the speech
         * has to be invisible to the chroma, onset and BS.1770 measurements,
         * or the DJ's own voice ends up recorded as part of the track it is
         * describing. See electron/speech.ts for the other half of that. */
        const duckGain = ctx.createGain();
        duckGain.gain.value = 1;
        const voiceGain = ctx.createGain();
        // The voice takes the slider's attenuation that the music already
        // has — see the compensation effect below.
        voiceGain.gain.value = Math.pow(10, -captureCompensationDbRef.current / 20);

        // Limiter — interim peak catcher via DynamicsCompressor. True
        // brick-wall limiting requires an AudioWorklet (Phase 4).
        const limiter = ctx.createDynamicsCompressor();
        // Tuned as a peak catcher, not a loudness compressor:
        //   threshold -1 dBFS = digital headroom ceiling, only true peaks engage
        //   knee 2          = soft transition over ±1 dB around threshold
        //   ratio 20        = effectively brick-wall for typical music transients
        //   attack 0.002s   = grabs fast enough to catch the first sample peak
        //   release 0.05s   = recovers in ~50ms so steady-state material isn't held down
        // Previous release of 0.25s held GR for a quarter second after each peak,
        // costing ~3 dB of average loudness on mastered music. Phase 4 will
        // replace this with a real lookahead brick-wall AudioWorklet.
        limiter.threshold.value = -1;
        limiter.knee.value = 2;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.05;

        const analyserNode = ctx.createAnalyser();
        analyserNode.fftSize = 2048;
        analyserNode.smoothingTimeConstant = 0.8;

        // Parallel stereo-channel analysers — for L/R correlation
        // (stereo width / phase) measurement in AudioStats.
        const splitter = ctx.createChannelSplitter(2);
        const analyserLNode = ctx.createAnalyser();
        const analyserRNode = ctx.createAnalyser();
        analyserLNode.fftSize = 1024;
        analyserRNode.fftSize = 1024;
        analyserLNode.smoothingTimeConstant = 0.5;
        analyserRNode.smoothingTimeConstant = 0.5;

        // The visualizer's own stereo pair, fed from visualTap. Separate from
        // analyserL/R because the output meter reads those, and a meter has
        // to show what is actually going out.
        const visualSplitter = ctx.createChannelSplitter(2);
        const visualAnalyserLNode = ctx.createAnalyser();
        const visualAnalyserRNode = ctx.createAnalyser();
        visualAnalyserLNode.fftSize = 1024;
        visualAnalyserRNode.fftSize = 1024;
        visualAnalyserLNode.smoothingTimeConstant = 0.5;
        visualAnalyserRNode.smoothingTimeConstant = 0.5;

        // Pre-EQ stereo analysers — tapped between preamp and EQ filters so
        // the AI Enhancer analyses the source music, NOT its own corrections.
        // Without this, a band boost from the engine would increase that
        // band's measured energy → engine cuts it back → closed feedback loop.
        const preEqSplitter = ctx.createChannelSplitter(2);
        const preEqAnalyserLNode = ctx.createAnalyser();
        const preEqAnalyserRNode = ctx.createAnalyser();
        // 1024 FFT (~47 Hz bins at 48 kHz) is plenty for the AI's ISO-10-band
        // aggregation — bins are aggregated into ~octave-wide bands anyway, so
        // halving the FFT size cuts those analysers' work in half with no
        // measurable difference in classification or correction quality.
        preEqAnalyserLNode.fftSize = 1024;
        preEqAnalyserRNode.fftSize = 1024;
        preEqAnalyserLNode.smoothingTimeConstant = 0.5;
        preEqAnalyserRNode.smoothingTimeConstant = 0.5;

        // Wire the chain:
        //   source → inputGain → preamp → eq filters → bass → mid → treble
        //         → panner → transition (Auto DJ) → limiter ─┬─→ duckGain ──┐
        //                                                    ├─→ splitter → analyserL/R (output meter)
        //                                                    └─→ visualTap → analyser, visual L/R
        //                          DJ commentary → voiceGain ──────────────┴→ masterGain → destination
        //
        // The limiter sits BEFORE masterGain so it only protects against
        // stage-overflow (preamp + EQ + enhancer can stack +30+ dB cumulative)
        // without compressing the user's volume knob. masterGain is the LAST
        // stage before the destination, so the volume control is a literal
        // multiplier: 250 % = 2.5×, even if that drives the digital output
        // above 0 dBFS and clips. The user asked for it explicitly — they get
        // it. The OS / hardware soft-clips loud transients, the user backs
        // off the knob if they don't like it.
        //
        // The analyser + stereo splitter tap from the LIMITED signal so the
        // visualizer reflects the audio content, not the user's chosen output
        // amplitude. (If we tapped after masterGain, the visualizer would die
        // at volume = 0 even though the audio is fine.)
        /* Level match, applied between the input and the preamp.
         *
         * Here rather than at masterGain because masterGain is the user's
         * volume and is a literal multiplier by design — silently moving it
         * would make the label a lie. Here rather than folded into inputGain
         * because that is per-device compensation, and the two want
         * different lifetimes.
         *
         * Note what is NOT downstream of this: the A/B raw tap and the
         * loudness worklet both hang off inputGain, so comparing raw against
         * processed still compares like for like, and the meter never sees
         * its own correction. */
        const autoLevel = ctx.createGain();
        autoLevel.gain.value = Math.pow(10, autoLevelDbRef.current / 20);

        source.connect(inputGain);
        inputGain.connect(autoLevel);
        autoLevel.connect(preamp);
        inputGain.connect(measureTap);
        const captureProbeNode = createCaptureProbe(inputGain);

        /* BS.1770 tap, fed from inputGain through measureTap — deliberately
         * upstream of every gain this measurement could ever drive. Measuring
         * after an auto-level would be a closed loop: the correction would
         * change the reading that produced it, exactly the trap the pre-EQ
         * analysers already exist to avoid for the EQ.
         *
         * inputGain itself is device compensation, constant per device, so
         * including it costs nothing and means we measure the signal the
         * rest of the chain actually works with. measureTap adds back only
         * what the volume slider took off before capture, so the reading is
         * the track's loudness and not the slider's position. */
        const [loudnessTap, onsetTap] = await Promise.all([
          createLoudnessTap(ctx),
          createOnsetTap(ctx),
        ]);
        if (cancelled) {
          loudnessTap?.dispose();
          onsetTap?.dispose();
          ctx.close();
          return;
        }
        if (onsetTap) {
          // Same tap point and the same reason: upstream of every gain, so
          // nothing we do to the signal can colour what the beat detector
          // sees.
          measureTap.connect(onsetTap.node);
          onsetTap.node.connect(limiter);
          onsetTapRef.current = onsetTap;
        }
        if (loudnessTap) {
          measureTap.connect(loudnessTap.node);
          // Keeps the node in the pulled graph: a worklet whose output
          // reaches nothing is not guaranteed to be scheduled. process()
          // never writes to the output buffer, so what arrives here is
          // silence. `check:loudness-tap` measured this as belt-and-braces
          // rather than load-bearing — the tap reads correctly without it —
          // but that was measured offline, and the cost is one connection
          // carrying silence, so it stays.
          loudnessTap.node.connect(limiter);
          loudnessTapRef.current = loudnessTap;
        }
        // Pre-EQ analyser splitter is wired but its FEED FROM PREAMP is
        // attached/detached dynamically based on `aiEnabled` — see the effect
        // below. When AI is off, these analyser nodes receive no audio and
        // their internal sliding buffers fall idle (no FFT work, no overhead).
        // The feed lands on preEqTap, which carries the capture compensation.
        preEqTap.connect(preEqSplitter);
        preEqSplitter.connect(preEqAnalyserLNode, 0, 0);
        preEqSplitter.connect(preEqAnalyserRNode, 1, 0);
        // Chroma wants frequency resolution, not time resolution: key is a
        // whole-track average, so it is read a couple of times a second and
        // an 8192-point FFT costs nothing. It hangs off the same splitter
        // so it attaches and detaches with the rest of the pre-EQ group.
        const chromaNode = ctx.createAnalyser();
        chromaNode.fftSize = 8192;
        // No smoothing: consecutive reads are averaged into the chroma total
        // anyway, and the analyser's own EMA would just correlate them.
        chromaNode.smoothingTimeConstant = 0;
        preEqSplitter.connect(chromaNode, 0, 0);
        chromaAnalyserRef.current = chromaNode;
        setChromaAnalyser(chromaNode);
        if (aiEnabledRef.current) {
          preamp.connect(preEqTap);
          preEqAttachedRef.current = true;
        } else {
          preEqAttachedRef.current = false;
        }
        let prev: AudioNode = preamp;
        for (const f of filters) {
          prev.connect(f);
          prev = f;
        }
        prev.connect(bassShelf);
        bassShelf.connect(midPeak);
        midPeak.connect(trebleShelf);

        // Effects rack (width / exciter / reverb) sits after the tone shelves
        // and before the panner, so everything it adds is still caught by the
        // limiter downstream.
        const effectsChain = buildEffectsChain(ctx, effectsStateRef.current);
        trebleShelf.connect(effectsChain.input);
        effectsChain.output.connect(panner);

        // A/B compare. Both taps sum into the limiter and exactly one is open,
        // so the switch lands BEFORE the limiter and masterGain — you're
        // comparing EQ + enhancer + effects against nothing, with the same
        // protection and the same volume knob on either side. The analysers
        // hang off the limiter, so the visualizer follows what you hear.
        const abProcessed = ctx.createGain();
        const abRaw = ctx.createGain();
        const bypassing = effectsStateRef.current.abBypass;
        abProcessed.gain.value = bypassing ? 0 : 1;
        abRaw.gain.value = bypassing ? 1 : 0;
        panner.connect(abProcessed);
        inputGain.connect(abRaw);

        /* Auto DJ's transition stage. Transparent at rest — dry at unity, a
         * 5 Hz high-pass, the echo send closed — and driven only while Auto DJ
         * hands one song to the next. See src/dj/seam.ts for the automation.
         *
         * Downstream of measureTap and the worklets, so a fade or an echo tail
         * is never folded into what the app learns about a song. Upstream of
         * the limiter, so an echo stacking on the last bar cannot go past full
         * scale, and of the meters and visuals, so they show what you hear.
         * Both A/B taps sum into its input, so the switch still lands before
         * the limiter as it always did. */
        const transition = createTransitionStage(ctx);
        abProcessed.connect(transition.input);
        abRaw.connect(transition.input);
        transition.output.connect(limiter);

        limiter.connect(duckGain);
        limiter.connect(splitter);
        limiter.connect(visualTap);
        visualTap.connect(analyserNode);
        visualTap.connect(visualSplitter);
        visualSplitter.connect(visualAnalyserLNode, 0, 0);
        visualSplitter.connect(visualAnalyserRNode, 1, 0);
        duckGain.connect(masterGain);
        voiceGain.connect(masterGain);
        // Unconditional, and the only connection to the destination that is.
        // See `silentSink` above for why it is a node and not a gain value.
        masterGain.connect(silentSink);
        silentSink.connect(ctx.destination);
        // Permanent. The playthrough effect connects this node, not masterGain,
        // to the destination.
        masterGain.connect(learnMuteGain);
        splitter.connect(analyserLNode, 0, 0);
        splitter.connect(analyserRNode, 1, 0);

        // Stash refs
        ctxRef.current = ctx;
        sourceRef.current = source;
        inputGainRef.current = inputGain;
        preampRef.current = preamp;
        autoLevelRef.current = autoLevel;
        filtersRef.current = filters;
        bassShelfRef.current = bassShelf;
        midPeakRef.current = midPeak;
        trebleShelfRef.current = trebleShelf;
        pannerRef.current = panner;
        effectsChainRef.current = effectsChain;
        abProcessedRef.current = abProcessed;
        abRawRef.current = abRaw;
        masterGainRef.current = masterGain;
        learnMuteGainRef.current = learnMuteGain;
        silentSinkRef.current = silentSink;
        duckGainRef.current = duckGain;
        voiceGainRef.current = voiceGain;
        transitionStageRef.current = transition;
        transitionRef.current = transition.nodes;
        limiterRef.current = limiter;
        setLimiter(limiter);
        analyserRef.current = analyserNode;
        splitterRef.current = splitter;
        analyserLRef.current = analyserLNode;
        analyserRRef.current = analyserRNode;
        measureTapRef.current = measureTap;
        visualTapRef.current = visualTap;
        preEqTapRef.current = preEqTap;
        visualSplitterRef.current = visualSplitter;
        visualAnalyserLRef.current = visualAnalyserLNode;
        visualAnalyserRRef.current = visualAnalyserRNode;
        preEqAnalyserLRef.current = preEqAnalyserLNode;
        preEqAnalyserRRef.current = preEqAnalyserRNode;
        destinationConnectedRef.current = false;

        // Apply current state to fresh nodes. Reset prev-applied so the
        // first apply writes every band.
        prevAppliedBandsRef.current = null;
        // No preamp copy: any stems wiring still held belongs to the graph
        // just torn down, and this one is wired, if at all, after it is built.
        setAutoTrimDb(
          applyEqState(ctx, preamp, filters, eqStateRef.current, enhancerStateRef.current, aiEnabledRef.current, prevAppliedBandsRef, null),
        );
        applyEnhancerState(
          ctx,
          bassShelf,
          midPeak,
          trebleShelf,
          panner,
          masterGain,
          enhancerStateRef.current,
        );

        setAnalyser(analyserNode);
        setCaptureProbe(captureProbeNode);
        setAnalyserL(analyserLNode);
        setAnalyserR(analyserRNode);
        setVisualAnalyserL(visualAnalyserLNode);
        setVisualAnalyserR(visualAnalyserRNode);
        setPreEqAnalyserL(preEqAnalyserLNode);
        setPreEqAnalyserR(preEqAnalyserRNode);
        setStatus('Listening');
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        setError(`Could not open audio device: ${message}`);
        setStatus('Error');
      }
    })();

    return () => {
      cancelled = true;
      analyserRef.current?.disconnect();
      analyserLRef.current?.disconnect();
      analyserRRef.current?.disconnect();
      splitterRef.current?.disconnect();
      measureTapRef.current?.disconnect();
      visualTapRef.current?.disconnect();
      preEqTapRef.current?.disconnect();
      visualSplitterRef.current?.disconnect();
      visualAnalyserLRef.current?.disconnect();
      visualAnalyserRRef.current?.disconnect();
      // Takes masterGain off ctx.destination too, when Live had it there. A
      // separate `analyser.disconnect(ctx.destination)` used to sit above this
      // for that job, but the analyser was never wired to the destination, so
      // it threw on every teardown into a catch that hid it.
      masterGainRef.current?.disconnect();
      learnMuteGainRef.current?.disconnect();
      silentSinkRef.current?.disconnect();
      duckGainRef.current?.disconnect();
      voiceGainRef.current?.disconnect();
      transitionStageRef.current?.disconnect();
      pannerRef.current?.disconnect();
      trebleShelfRef.current?.disconnect();
      midPeakRef.current?.disconnect();
      bassShelfRef.current?.disconnect();
      filtersRef.current.forEach((f) => f.disconnect());
      preampRef.current?.disconnect();
      sourceRef.current?.disconnect();
      // Note: stream lifecycle is owned by useAudioSource — we don't stop tracks here.
      ctxRef.current?.close().catch(() => {});

      ctxRef.current = null;
      sourceRef.current = null;
      preampRef.current = null;
      autoLevelRef.current = null;
      filtersRef.current = [];
      bassShelfRef.current = null;
      midPeakRef.current = null;
      trebleShelfRef.current = null;
      pannerRef.current = null;
      effectsChainRef.current?.dispose();
      effectsChainRef.current = null;
      loudnessTapRef.current?.dispose();
      loudnessTapRef.current = null;
      onsetTapRef.current?.dispose();
      onsetTapRef.current = null;
      abProcessedRef.current = null;
      abRawRef.current = null;
      masterGainRef.current = null;
      learnMuteGainRef.current = null;
      silentSinkRef.current = null;
      duckGainRef.current = null;
      voiceGainRef.current = null;
      transitionStageRef.current = null;
      transitionRef.current = null;
      analyserRef.current = null;
      analyserLRef.current = null;
      analyserRRef.current = null;
      splitterRef.current = null;
      measureTapRef.current = null;
      visualTapRef.current = null;
      preEqTapRef.current = null;
      visualSplitterRef.current = null;
      visualAnalyserLRef.current = null;
      visualAnalyserRRef.current = null;
      limiterRef.current = null;
      setLimiter(null);
      destinationConnectedRef.current = false;
    };
  }, [stream, eqState.bandCount]);

  // Follow the slider as it moves. A ramp rather than a jump: a volume key
  // sends a burst of small steps, and the visuals should glide through them.
  // While Stems is open the wiring takes all three taps instead: the
  // measurement taps hear the player's raw output, already at full level,
  // and visualTap has to follow the volume as the sound plays it, which can
  // be D behind the slider. See applyCaptureCompensation.
  //
  // The DJ's voice gets the opposite. The music reaches us already turned
  // down by the slider; the voice is made in here at full scale, so the
  // slider never touched it, and the lower the Mac's volume the more the
  // voice drowned the song. Measured on the first real recording: speech at
  // -20 dB RMS over music at -53. Taking the same attenuation off the voice
  // keeps the two where they belong relative to each other, and the slider
  // turns both down, as a volume control should.
  useEffect(() => {
    const ctx = ctxRef.current;
    const measureTap = measureTapRef.current;
    const visualTap = visualTapRef.current;
    const preEqTap = preEqTapRef.current;
    if (!ctx || !measureTap || !visualTap || !preEqTap) return;
    const linear = Math.pow(10, captureCompensationDb / 20);
    applyCaptureCompensation({ ctx, measureTap, preEqTap, visualTap }, stemsWiringRef.current, linear, PARAM_RAMP);
    voiceGainRef.current?.gain.setTargetAtTime(1 / linear, ctx.currentTime, PARAM_RAMP);
  }, [captureCompensationDb, analyser, stemsPlayerState]);

  /* ─────────────────────────────────────────────────────────────
     Slider/preset/bypass changes — update node params in place.
     When AI Enhance is on, the AI tick below is the sole writer to
     filter.gain (it reads eqStateRef.current and writes base+delta).
     If THIS effect also ran, the two would alternate setTargetAtTime
     calls every 100 ms and the slider thumb would visibly jitter.
     Gate accordingly. Preamp + bypass are still applied either way.
     ───────────────────────────────────────────────────────────── */

  /** Previous baseline band values — used to only re-schedule the bands
   *  whose gain has actually changed. Avoids 31 setTargetAtTime calls on
   *  every single-band drag tick. Initialised lazily; first apply after a
   *  graph rebuild always writes every band. */
  const prevAppliedBandsRef = useRef<number[] | null>(null);

  useEffect(() => {
    const ctx = ctxRef.current;
    const preamp = preampRef.current;
    const filters = filtersRef.current;
    if (!ctx || !preamp || filters.length === 0) return;
    setAutoTrimDb(
      applyEqState(ctx, preamp, filters, eqState, enhancerState, aiEnabled, prevAppliedBandsRef, stemsWiringRef.current?.preampCopy ?? null),
    );
  }, [eqState, enhancerState, aiEnabled]);

  /* Level match — ramp when the track changes. Slow enough not to read as a
   * jump mid-programme, fast enough to be finished before anyone has judged
   * the new track's level. */
  useEffect(() => {
    const ctx = ctxRef.current;
    const node = autoLevelRef.current;
    if (!ctx || !node) return;
    const linear = Math.pow(10, autoLevelDb / 20);
    node.gain.setTargetAtTime(linear, ctx.currentTime, AUTO_LEVEL_TAU_S);
    // preEqTap's copy while Stems is open: see stemsWiring.ts.
    stemsWiringRef.current?.autoLevelCopy.gain.setTargetAtTime(linear, ctx.currentTime, AUTO_LEVEL_TAU_S);
  }, [autoLevelDb]);

  /* Input compensation — smoothly ramp the input-gain node when the
   * compensation value changes (e.g. user switched from BlackHole to mic). */
  useEffect(() => {
    const ctx = ctxRef.current;
    const inputGain = inputGainRef.current;
    if (!ctx || !inputGain) return;
    const linear = Math.pow(10, inputCompensationDb / 20);
    inputGain.gain.setTargetAtTime(linear, ctx.currentTime, PARAM_RAMP);
  }, [inputCompensationDb]);

  /* Effects rack — the graph-build effect deliberately ignores effectsState
   * (a width tweak must not rebuild the AudioContext), so this is the only
   * thing keeping the rack's nodes in sync with the UI. */
  useEffect(() => {
    effectsChainRef.current?.apply(effectsState);
  }, [effectsState]);

  /* Switching AI Enhance off entirely stops the tick loop above, so the
   * hand-back it does on its own can't run. Do it here instead. */
  useEffect(() => {
    if (aiEnabled) return;
    if (aiEffectsRef?.current) aiEffectsRef.current.active = false;
    effectsChainRef.current?.apply(effectsStateRef.current);
  }, [aiEnabled, aiEffectsRef]);

  /* Reverb decay is the one expensive change: it regenerates the impulse
   * response, allocating sampleRate x decay x 2 floats — megabytes at the
   * top of the range. Debounced so dragging the slider builds one buffer
   * when you let go rather than sixty on the way there. */
  useEffect(() => {
    const chain = effectsChainRef.current;
    if (!chain) return;
    const decay = effectsState.reverbDecay;
    const t = window.setTimeout(() => chain.setDecay(decay), 150);
    return () => window.clearTimeout(t);
  }, [effectsState.reverbDecay]);

  /* A/B compare crossfade. Ramped rather than switched so the flip doesn't
   * click — which would itself colour the comparison. */
  useEffect(() => {
    const ctx = ctxRef.current;
    const processed = abProcessedRef.current;
    const raw = abRawRef.current;
    if (!ctx || !processed || !raw) return;
    const now = ctx.currentTime;
    processed.gain.setTargetAtTime(effectsState.abBypass ? 0 : 1, now, PARAM_RAMP);
    raw.gain.setTargetAtTime(effectsState.abBypass ? 1 : 0, now, PARAM_RAMP);
  }, [effectsState.abBypass]);

  /* Pre-EQ analyser attach/detach — only feed the AI analyser splitter when
   * the enhancer is enabled. When disabled, the splitter receives no audio
   * and the downstream AnalyserNodes don't maintain any sliding buffer or
   * burn CPU, fully offloading AI overhead. */
  useEffect(() => {
    const preamp = preampRef.current;
    const tap = preEqTapRef.current;
    if (!preamp || !tap) return;
    // While Stems is open preamp carries the stem mix, so the wiring feeds the
    // tap from its copies instead. Its unwire puts preamp back if attached.
    const wiring = stemsWiringRef.current;
    if (wiring) {
      wiring.setPreEqAttached(aiEnabled);
      preEqAttachedRef.current = aiEnabled;
      return;
    }
    if (aiEnabled && !preEqAttachedRef.current) {
      try {
        preamp.connect(tap);
        preEqAttachedRef.current = true;
      } catch {
        // Already connected — ignore.
      }
    } else if (!aiEnabled && preEqAttachedRef.current) {
      try {
        preamp.disconnect(tap);
      } catch {
        // Not connected — ignore.
      }
      preEqAttachedRef.current = false;
    }
  }, [aiEnabled, analyser]);

  /* ─────────────────────────────────────────────────────────────
     Stems. While the screen is open (stemsDelayS non-null) the
     capture goes through the stems player instead of on into the
     graph: the stem mix to the sound path, the raw capture D late to
     the measurement taps. See stemsWiring.ts. Closing puts today's
     graph back exactly.
     ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (stemsDelayS === null) return;
    const ctx = ctxRef.current;
    const inputGain = inputGainRef.current;
    const autoLevel = autoLevelRef.current;
    const abRaw = abRawRef.current;
    const measureTap = measureTapRef.current;
    const preEqTap = preEqTapRef.current;
    const preamp = preampRef.current;
    const visualTap = visualTapRef.current;
    if (!ctx || !inputGain || !autoLevel || !abRaw || !measureTap || !preEqTap || !preamp || !visualTap) return;

    // Set by the cleanup. A player that resolves after it, from a rebuild, a
    // close or a new D, would otherwise wire itself into a graph nobody tracks
    // any more, where nothing could ever unwire it.
    let cancelled = false;
    let player: StemsPlayer | null = null;
    let wiring: StemsWiring | null = null;
    // A throw in process() stops the processor for good: the sound path goes
    // silent with the graph still wired, and nothing else says so. As failed,
    // the screen says why, and closing it unwires back to live (anti-goal 3).
    // A listener rather than onprocessorerror, which the player's own logging
    // already holds.
    const onCrash = () => setStemsPlayerState({ kind: 'failed', message: 'Separation stopped: the stems player crashed' });
    const generation = ++stemsGenerationRef.current;
    createStemsPlayer(ctx, { delayFrames: delayFrames(stemsDelayS, ctx.sampleRate), generation })
      .then((p) => {
        // A rebuild tears the graph down before this effect is cleaned up,
        // which waits for the new graph, so the cleanup flag alone leaves a
        // window where the player lands on a context already closed. The run
        // for the new graph makes its own.
        if (cancelled || ctxRef.current !== ctx) {
          p.dispose();
          return;
        }
        player = p;
        p.node.addEventListener('processorerror', onCrash);
        wiring = wireStems(
          {
            ctx, inputGain, autoLevel, abRaw, measureTap, preEqTap, preamp, visualTap,
            preEqAttached: preEqAttachedRef.current,
            captureCompensation: Math.pow(10, captureCompensationDbRef.current / 20),
          },
          p,
        );
        stemsWiringRef.current = wiring;
        // A level-match ramp still under way at wire time would leave the copy
        // wherever wiring caught it, for the rest of the track. The same
        // target and time constant carry it the rest of the way beside the
        // real one.
        wiring.autoLevelCopy.gain.setTargetAtTime(Math.pow(10, autoLevelDbRef.current / 20), ctx.currentTime, AUTO_LEVEL_TAU_S);
        setStemsPlayerState({ kind: 'ready', player: p });
      })
      .catch((err) => {
        if (cancelled || ctxRef.current !== ctx) return;
        setStemsPlayerState({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
      player?.node.removeEventListener('processorerror', onCrash);
      wiring?.unwire();
      stemsWiringRef.current = null;
      player?.dispose();
      setStemsPlayerState(STEMS_NONE);
    };
  }, [stemsDelayS, analyser]);

  /* AI Enhancer tick — when on, re-apply baseline + delta every 100 ms so
   * the continuously-changing AI delta drives the filter gains. When off,
   * deltaRef contents are zero and the regular eqState effect above handles
   * everything. */
  useEffect(() => {
    if (!aiEnabled || !aiDeltaRef) return;
    /** Effective curve (baseline + AI delta), reused each tick so the
     *  10 Hz loop doesn't allocate. */
    let effective: number[] = [];
    /** Last auto-trim value pushed to React state. The trim moves
     *  continuously while the AI adapts; committing every 0.01 dB would
     *  re-render the Enhancer readout 10×/sec for no visible change. */
    let lastReportedTrim = Number.NaN;
    /** Whether the AI was driving the rack on the previous tick. Needed so
     *  switching Auto effects off hands the rack back: the apply() below only
     *  runs while active, so without this the chain would keep whatever width
     *  and exciter the AI last wrote until something else touched
     *  effectsState. */
    let fxWasActive = false;
    const id = window.setInterval(() => {
      const ctx = ctxRef.current;
      const filters = filtersRef.current;
      const preamp = preampRef.current;
      if (!ctx || !preamp || filters.length === 0) return;
      const s = eqStateRef.current;
      if (s.bypass) return;
      const delta = aiDeltaRef.current;
      const now = ctx.currentTime;

      /* Auto headroom trim, recomputed over the curve we're ABOUT to apply.
       *
       * applyEqState() can't do this for us: it derives its trim from the
       * user's baseline bands alone and then bails out (`if (aiEnabled)
       * return trimDb`) precisely so it doesn't fight this loop over
       * filter.gain. So while the AI was on, up to 12 dB per band of boost
       * went in with the trim still sized for the baseline — reintroducing
       * the exact failure toneSectionPeakDb exists to prevent: the excess
       * lands on a master already near -1 dBFS, the limiter eats it, and
       * AI-on ends up quieter AND more compressed than flat. Which reads,
       * on an A/B, as "the AI sounds worse".
       */
      if (effective.length !== filters.length) effective = new Array(filters.length).fill(0);
      for (let i = 0; i < filters.length; i++) {
        effective[i] = (s.bands[i] ?? 0) + (delta[i] ?? 0);
      }
      const enh = enhancerStateRef.current;
      const enhBypassed = enh.bypass;
      const trimDb = toneSectionPeakDb(
        effective,
        frequenciesFor(s.bandCount),
        qFor(s.bandCount),
        enhBypassed ? 0 : enh.bass,
        enhBypassed ? 0 : enh.treble,
        enhBypassed ? 0 : enh.mid,
        ctx.sampleRate,
      );
      const preampGain = Math.pow(10, (s.preamp - trimDb) / 20);
      preamp.gain.setTargetAtTime(preampGain, now, PARAM_RAMP);
      // preEqTap's copy while Stems is open: see stemsWiring.ts.
      stemsWiringRef.current?.preampCopy.gain.setTargetAtTime(preampGain, now, PARAM_RAMP);

      /* Effects rack, when the AI is driving it. Merged here rather than in
       * the effectsState effect below because these values change 10x/sec and
       * routing them through React state would re-render the panel at that
       * rate and rewrite localStorage continuously. The user's own state stays
       * the source of truth for everything the AI doesn't touch (reverb, A/B)
       * and for all of it once this is switched off. */
      const fx = aiEffectsRef?.current;
      if (fx?.active) {
        effectsChainRef.current?.apply({
          ...effectsStateRef.current,
          width: fx.width,
          exciter: fx.exciter,
          exciterFreq: fx.exciterFreq,
        });
        fxWasActive = true;
      } else if (fxWasActive) {
        effectsChainRef.current?.apply(effectsStateRef.current);
        fxWasActive = false;
      }
      if (!(Math.abs(trimDb - lastReportedTrim) < 0.1)) {
        lastReportedTrim = trimDb;
        setAutoTrimDb(trimDb);
      }
      // Keep prevAppliedBandsRef in sync with what we're actually scheduling.
      // Critical for the AI-off transition: when the user disables AI, the
      // eqState effect runs with its dirty-band diff. If we didn't track the
      // AI-influenced values here, the diff would compare stale baseline-vs-
      // baseline and skip — leaving filters stuck at base+delta until the
      // user moves a slider.
      let prev = prevAppliedBandsRef.current;
      if (prev === null || prev.length !== filters.length) {
        prev = new Array(filters.length).fill(0);
        prevAppliedBandsRef.current = prev;
      }
      for (let i = 0; i < filters.length; i++) {
        const base = s.bands[i] ?? 0;
        const d = delta[i] ?? 0;
        const v = base + d;
        filters[i].gain.setTargetAtTime(v, now, aiSetTargetTau);
        prev[i] = v;
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [aiEnabled, aiDeltaRef, aiSetTargetTau]);

  useEffect(() => {
    const ctx = ctxRef.current;
    const bassShelf = bassShelfRef.current;
    const midPeak = midPeakRef.current;
    const trebleShelf = trebleShelfRef.current;
    const panner = pannerRef.current;
    const masterGain = masterGainRef.current;
    if (!ctx || !bassShelf || !midPeak || !trebleShelf || !panner || !masterGain) return;
    applyEnhancerState(ctx, bassShelf, midPeak, trebleShelf, panner, masterGain, enhancerState);
  }, [enhancerState]);

  /* ─────────────────────────────────────────────────────────────
     Output sink routing — sends ctx.destination to a specific
     audiooutput device instead of following the OS default. Needed
     when the OS default is a virtual device (e.g. BlackHole) and
     using it for playback would feed back into our own capture.
     Runs after a fresh graph build (analyser dep) and on user
     changes (outputDeviceId dep).
     ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    const ctx = ctxRef.current as AudioContextWithSink | null;
    if (!ctx || typeof ctx.setSinkId !== 'function') return;
    ctx.setSinkId(outputDeviceId ?? '').catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      setError(`${SINK_ERROR_PREFIX}${message}`);
    });
  }, [outputDeviceId, analyser]);

  /* The effect above only runs when the selection or the graph changes, and a
   * device leaving and coming back changes neither — so AirPods reconnecting
   * left the context pointed at a sink that had been torn down, with nothing
   * ever applying it again. Re-apply on return only: on a healthy context
   * setSinkId is an audible glitch, so it must not run for every devicechange
   * on the machine. See useDeviceReturn. */
  useDeviceReturn('audiooutput', outputDeviceId, () => {
    const ctx = ctxRef.current as AudioContextWithSink | null;
    if (!ctx || typeof ctx.setSinkId !== 'function' || !outputDeviceId) return;
    ctx
      .setSinkId(outputDeviceId)
      .then(() => {
        // Only clear the error this path could have caused. The slot is
        // shared, and a failed device open must not be wiped by a sink that
        // happened to come back.
        setError((e) => (e?.startsWith(SINK_ERROR_PREFIX) ? null : e));
      })
      .catch((err) => {
        const message = err instanceof Error ? err.message : String(err);
        setError(`${SINK_ERROR_PREFIX}${message}`);
      });
  });

  /* ─────────────────────────────────────────────────────────────
     Context liveness.

     If the audio hardware stalls or gets reset while the app sits
     idle, Chromium parks the context in 'suspended' and the explicit
     sink stops applying. Neither `stream` identity nor
     `outputDeviceId` changes, so the graph-build and sink effects
     above never re-run — playback stays dead until the user re-picks
     a device by hand. Resume on statechange, and re-check on window
     focus for the case where the context was already parked before
     we attached (no event left to catch).

     Re-assert the sink only after an actual resume: setSinkId on a
     healthy context is an audible glitch, so we don't do it on every
     focus.
     ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    const ctx = ctxRef.current as AudioContextWithSink | null;
    if (!ctx) return;

    const heal = () => {
      if (ctx.state !== 'suspended') return;
      ctx
        .resume()
        .then(() => {
          if (typeof ctx.setSinkId === 'function') {
            return ctx.setSinkId(outputDeviceId ?? '');
          }
        })
        .catch(() => {
          // Context closed underneath us, or the sink vanished. The
          // graph rebuild that follows a source recovery covers both.
        });
    };

    ctx.addEventListener('statechange', heal);
    window.addEventListener('focus', heal);
    heal();
    return () => {
      ctx.removeEventListener('statechange', heal);
      window.removeEventListener('focus', heal);
    };
  }, [outputDeviceId, analyser]);

  /* ─────────────────────────────────────────────────────────────
     Playthrough toggle.
     ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    const ctx = ctxRef.current;
    const learnMuteGain = learnMuteGainRef.current;
    if (!ctx || !learnMuteGain) return;

    if (playthrough && !destinationConnectedRef.current) {
      learnMuteGain.connect(ctx.destination);
      destinationConnectedRef.current = true;
    } else if (!playthrough && destinationConnectedRef.current) {
      try {
        learnMuteGain.disconnect(ctx.destination);
      } catch {
        // ignore
      }
      destinationConnectedRef.current = false;
    }
  }, [playthrough, analyser]);

  // Ramped, not stepped, so a mute never clicks. The node is rebuilt with the
  // graph and starts open; App re-applies the stored flag when that happens.
  const setLearnMuted = useCallback((muted: boolean) => {
    const ctx = ctxRef.current;
    const node = learnMuteGainRef.current;
    if (!ctx || !node) return;
    node.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, LEARN_MUTE_TAU_S);
  }, []);

  return {
    analyser,
    captureProbe,
    analyserL,
    analyserR,
    visualAnalyserL,
    visualAnalyserR,
    preEqAnalyserL,
    preEqAnalyserR,
    chromaAnalyser,
    limiter,
    autoTrimDb,
    loudnessTapRef,
    onsetTapRef,
    duckGainRef,
    voiceGainRef,
    transitionRef,
    setLearnMuted,
    stemsPlayerState,
    error,
    status,
  };
}

/** Probe grid for the auto-trim peak search. 96 log-spaced points over
 *  20 Hz–20 kHz is ~1/7-octave — fine enough to land on a cascade peak to
 *  within ~0.1 dB, cheap enough to run on every slider tick. */
const TRIM_PROBE_FREQS = logSpacedFrequencies(96);

/**
 * Peak gain (dB) of the tone section: the EQ band cascade plus the
 * enhancer's bass/treble shelves. Never negative — we only ever give
 * headroom back, never add gain.
 *
 * Why this exists: overlapping biquads sum. Ten 1-octave bands at +6 dB
 * (Q 1.41, with shelves on the ends) peak around +9 dB, not +6. That excess
 * lands on a master already mixed to ~-1 dBFS, so it goes straight into the
 * limiter — measured ~8.4 dB of gain reduction for ~0.5 dB of real level.
 * The result is an accidental compressor: pumping, smeared transients, and
 * a curve that sounds worse than bypass. Trimming the preamp by the cascade
 * peak makes a boost change TONE rather than LEVEL, which is what the
 * sliders claim to do, and keeps the limiter idle on normal material.
 */
function toneSectionPeakDb(
  bands: number[],
  bandFreqs: number[],
  q: number,
  enhancerBassDb: number,
  enhancerTrebleDb: number,
  enhancerMidDb: number,
  sampleRate: number,
): number {
  const set = buildBandCoefs(
    bands,
    bandFreqs,
    q,
    0,
    enhancerBassDb,
    enhancerTrebleDb,
    enhancerMidDb,
    sampleRate,
  );
  let peak = 0;
  for (let i = 0; i < TRIM_PROBE_FREQS.length; i++) {
    const v = responseCurveDb(TRIM_PROBE_FREQS[i], set, sampleRate);
    if (v > peak) peak = v;
  }
  return peak;
}

function applyEqState(
  ctx: AudioContext,
  preamp: GainNode,
  filters: BiquadFilterNode[],
  state: EQState,
  enhancerState: EnhancerState,
  aiEnabled: boolean,
  prevAppliedRef: { current: number[] | null },
  /** preEqTap's copy of the preamp while Stems is open, written beside every
   *  preamp write: see stemsWiring.ts. */
  preampCopy: GainNode | null,
): number {
  const now = ctx.currentTime;
  if (state.bypass) {
    preamp.gain.setTargetAtTime(1, now, PARAM_RAMP);
    preampCopy?.gain.setTargetAtTime(1, now, PARAM_RAMP);
    // Force-zero all bands regardless of diff (bypass overrides any in-flight ramp).
    for (const f of filters) f.gain.setTargetAtTime(0, now, PARAM_RAMP);
    prevAppliedRef.current = new Array(filters.length).fill(0);
    return 0;
  }
  // Auto headroom trim. Applied to the NODE only — `state.preamp` is a
  // user-facing control and stays exactly where the user put it, so the UI
  // keeps reading back their own value. Their preamp and this trim simply
  // sum in dB before hitting the gain node.
  const enhBypassed = enhancerState.bypass;
  const trimDb = toneSectionPeakDb(
    state.bands,
    frequenciesFor(state.bandCount),
    qFor(state.bandCount),
    enhBypassed ? 0 : enhancerState.bass,
    enhBypassed ? 0 : enhancerState.treble,
    enhBypassed ? 0 : enhancerState.mid,
    ctx.sampleRate,
  );
  const preampGain = Math.pow(10, (state.preamp - trimDb) / 20);
  preamp.gain.setTargetAtTime(preampGain, now, PARAM_RAMP);
  preampCopy?.gain.setTargetAtTime(preampGain, now, PARAM_RAMP);
  // When AI is on, the AI tick owns filter gains AND the preamp — it
  // recomputes the trim over baseline+delta, which is the only place that
  // knows the full curve. The preamp write above is a baseline-only estimate
  // that the next AI tick (≤100 ms) supersedes.
  if (aiEnabled) return trimDb;
  // Per-band dirty diff. First call after a graph rebuild OR bandCount change
  // writes all bands; subsequent calls only write bands whose value moved.
  const prev = prevAppliedRef.current;
  const fresh = prev === null || prev.length !== filters.length;
  if (fresh) {
    const next = new Array(filters.length).fill(0);
    for (let i = 0; i < filters.length; i++) {
      const v = state.bands[i] ?? 0;
      filters[i].gain.setTargetAtTime(v, now, PARAM_RAMP);
      next[i] = v;
    }
    prevAppliedRef.current = next;
    return trimDb;
  }
  for (let i = 0; i < filters.length; i++) {
    const v = state.bands[i] ?? 0;
    if (v !== prev[i]) {
      filters[i].gain.setTargetAtTime(v, now, PARAM_RAMP);
      prev[i] = v;
    }
  }
  return trimDb;
}

function applyEnhancerState(
  ctx: AudioContext,
  bassShelf: BiquadFilterNode,
  midPeak: BiquadFilterNode,
  trebleShelf: BiquadFilterNode,
  panner: StereoPannerNode,
  masterGain: GainNode,
  state: EnhancerState,
): void {
  const now = ctx.currentTime;
  if (state.bypass) {
    bassShelf.gain.setTargetAtTime(0, now, PARAM_RAMP);
    midPeak.gain.setTargetAtTime(0, now, PARAM_RAMP);
    trebleShelf.gain.setTargetAtTime(0, now, PARAM_RAMP);
    panner.pan.setTargetAtTime(0, now, PARAM_RAMP);
    masterGain.gain.setTargetAtTime(1, now, PARAM_RAMP);
    return;
  }
  bassShelf.gain.setTargetAtTime(state.bass, now, PARAM_RAMP);
  midPeak.gain.setTargetAtTime(state.mid, now, PARAM_RAMP);
  trebleShelf.gain.setTargetAtTime(state.treble, now, PARAM_RAMP);
  panner.pan.setTargetAtTime(state.balance / 100, now, PARAM_RAMP);
  masterGain.gain.setTargetAtTime(state.volume / 100, now, PARAM_RAMP);
}
