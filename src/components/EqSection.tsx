import { useCallback, useMemo, useRef, useState } from 'react';
import { EqPanel } from './EqPanel';
import { useAiEnhancer, type AiEffectTargets, type AiEnhancerStatus } from '../audio/useAiEnhancer';
import { useCurrentlyPlayingId } from '../spotify/SpotifyProvider';
import type { UseTrackMemoryReturn } from '../state/trackMemory';
import type { LoudnessTap } from '../audio/loudnessTap';
import type { OnsetTap } from '../audio/onsetTap';
import { frequenciesFor, type UseEQReturn } from '../state/eq';
import type { UseEnhancerReturn } from '../state/enhancer';
import type { UseEffectsRackReturn } from '../state/effects';
import type { MeasureMode } from '../dj/learnPlan';
import type { PaletteId } from '../state/settings';
import type { Palette } from '../visualizers/palettes';

/**
 * Owns the AI-Enhancer plumbing (useAiEnhancer + the threshold-diff onTick
 * that throttles 10 Hz engine ticks down to 1–2 React renders/sec) and the
 * stable handleSetBand wrapper that notifies the AI of user touches.
 *
 * Does NOT own useEQ / useEnhancer — App still calls those so the audio
 * engine (which lives in App) can see fresh eq + enhancer state directly
 * without a context round-trip on every slider tick.
 *
 * Reading order inside EqSection (avoids the AI engine doing useless work):
 *   - aiHandle.noteUserTouch reaches handleSetBand via a ref bridge — the
 *     hook returns a fresh object literal each render, so we can't read it
 *     directly inside a stable useCallback.
 *   - aiDelta / bandAutoActive setState updates flow ONLY when band values
 *     have moved by > 0.05 dB (visually distinguishable on the slider thumb).
 */

interface Props {
  eq: UseEQReturn;
  enhancer: UseEnhancerReturn;
  /** Effects rack, passed whole rather than flattened — see EffectsPanel. */
  effects: UseEffectsRackReturn;
  /** Pre-EQ analyser nodes feeding the AI Enhancer's FFT. Null when the
   *  audio graph hasn't built yet (no stream). */
  preEqAnalyserL: AnalyserNode | null;
  preEqAnalyserR: AnalyserNode | null;
  /** Large-FFT pre-EQ analyser the enhancer folds chroma from. */
  chromaAnalyser: AnalyserNode | null;
  /** Post-EQ analyser — drives the response-curve halo + per-band activity. */
  analyser: AnalyserNode | null;
  /** Post-EQ stereo analysers — drive the Enhancer's per-channel output meter. */
  analyserL: AnalyserNode | null;
  analyserR: AnalyserNode | null;
  /** Peak catcher — drives the effects bar's live gain-reduction meter. */
  limiter: DynamicsCompressorNode | null;
  /** Peak catcher, for the Enhancer's live gain-reduction readout. */
  /** Headroom the EQ auto-trim is giving back, dB. */
  /** Shared per-band AI delta ref. The audio engine reads it each tick to
   *  add on top of the user's baseline; useAiEnhancer writes to it. */
  aiDeltaRef: { current: number[] };
  /** Shared baseline ref — the audio engine + AI engine both read it. */
  baselineRef: { current: number[] };
  /** Shared AI effect targets — written here, read by the audio engine. */
  aiEffectsRef: { current: AiEffectTargets };
  /** The enhancer's latest status, mirrored for the DJ view's "AI at work"
   *  card. A ref, not lifted state: see App's LiveMeasurement on why App
   *  must not re-render at the rate this changes. */
  aiStatusRef: { current: AiEnhancerStatus | null };
  /** Handed to the enhancer: which measurements a learning run lets through. */
  measureGateRef: { current: { mode: MeasureMode } };
  /** A learning run's own integrated LUFS for the track being committed.
   *  undefined means ordinary listening: read the meter. */
  learnLufsRef: { current: number | null | undefined };
  /** The track a learning run says is playing, null between its slices.
   *  undefined means ordinary listening: use Spotify's playing id. A run
   *  cannot leave this to polling, which lags a seek or a song change by up
   *  to a poll and would fold one song's audio into the other's record. */
  measuringTrackIdOverride?: string | null;
  /** What the app has learned about each track it has played. Lets the
   *  enhancer start a known track already corrected instead of spending its
   *  first 20 s measuring something it has measured before. Owned by App so
   *  Settings can report and clear the same store. */
  trackMemory: UseTrackMemoryReturn;
  /** BS.1770 tap on the raw input. Read at each track boundary for that
   *  track's integrated loudness, then reset for the next one. */
  loudnessTapRef: { current: LoudnessTap | null };
  /** Onset envelope tap the enhancer estimates tempo from. */
  onsetTapRef: { current: OnsetTap | null };
  /**
   * Live key and tempo of the playing track, pushed up for the DJ view.
   *
   * Only the two measurements, not the whole status: the rest of it moves
   * several times a second and App re-rendering at that rate would be a
   * needless cost. Key and tempo change once per track.
   */
  onMeasurement: (m: { key: number | null; keyConfidence: number; bpm: number | null; bpmConfidence: number } | null) => void;
  /** When false, the response-curve halo + band-activity RAF loops pause. */
  active: boolean;
  /** Live (playthrough) state, owned by App because the audio source toggle
   *  also depends on it. */
  playthrough: boolean;
  togglePlaythrough: () => void;
  hasSource: boolean;
  accent: string;
  paletteId: PaletteId;
  /** Album-art derived palette. When non-null, overrides the static palette
   *  lookup for the EQ band-activity ombre. */
  paletteOverride: Palette | null;
}

const AI_DELTA_THRESHOLD_DB = 0.05;

export function EqSection({
  eq,
  enhancer,
  effects,
  preEqAnalyserL,
  preEqAnalyserR,
  chromaAnalyser,
  analyser,
  analyserL,
  analyserR,
  limiter,
  aiDeltaRef,
  baselineRef,
  aiEffectsRef,
  aiStatusRef,
  trackMemory,
  loudnessTapRef,
  onsetTapRef,
  measureGateRef,
  learnLufsRef,
  measuringTrackIdOverride,
  onMeasurement,
  active,
  playthrough,
  togglePlaythrough,
  hasSource,
  accent,
  paletteId,
  paletteOverride,
}: Props) {
  // Per-band AI delta mirrored from the engine's ref into React state so
  // the slider thumbs visually follow the AI's adjustments. Updated 10×/sec
  // upstream, throttled below the AI_DELTA_THRESHOLD before reaching state.
  const [aiDelta, setAiDelta] = useState<number[]>(
    () => new Array(eq.state.bandCount).fill(0),
  );
  // Transient per-band "just nudged" flags — true for ~500ms after a >0.05dB
  // change, drives the slider-pulse animation.
  const [bandAutoActive, setBandAutoActive] = useState<boolean[]>(
    () => new Array(eq.state.bandCount).fill(false),
  );
  // What the enhancer is currently doing. The hook only calls onStatus when a
  // field actually changes, so this can be a plain setState.
  const [aiStatus, setAiStatus] = useState<AiEnhancerStatus | null>(null);
  // Through a ref so the onStatus callback stays stable — it is handed to the
  // enhancer once and a changing identity would re-run its effect.
  const onMeasurementRef = useRef(onMeasurement);
  onMeasurementRef.current = onMeasurement;
  const flashClearTimersRef = useRef<number[]>([]);
  const playingId = useCurrentlyPlayingId();
  const trackId = measuringTrackIdOverride !== undefined ? measuringTrackIdOverride : playingId;
  // Looked up per render rather than per tick — the enhancer reads it through
  // a ref, and it only matters on the tick where trackId changes.
  const recalled = trackMemory.recall(trackId);
  // Last AI-delta value we actually dispatched to React state. The AI tick
  // fires 10×/sec but band values usually drift by tiny fractional dBs; we
  // only dispatch when any band has moved by a perceptible amount. This
  // collapses 10 renders/sec down to roughly 1–2/sec under normal use.
  const lastDispatchedAiDeltaRef = useRef<number[]>([]);
  // Stable bandFreqs reference (frequenciesFor builds a fresh array each call);
  // useAiEnhancer's effect deps include this so an unstable identity would
  // tear down + rebuild the engine on every render.
  const aiBandFreqs = useMemo(
    () => frequenciesFor(eq.state.bandCount),
    [eq.state.bandCount],
  );
  const aiHandle = useAiEnhancer({
    analyserL: preEqAnalyserL,
    analyserR: preEqAnalyserR,
    chromaAnalyser,
    onsetTapRef,
    enabled: eq.state.aiEnhance,
    bandCount: eq.state.bandCount,
    locked: eq.state.locked,
    profileId: eq.state.aiProfile,
    adapt: eq.state.aiAdapt,
    loudnessComp: eq.state.aiLoudnessComp,
    driveEffects: eq.state.aiEffects,
    trackId,
    recalled,
    measureGateRef,
    // The enhancer knows about track boundaries; loudness is measured
    // elsewhere. Joining them here keeps the enhancer about spectrum and
    // means the meter is read and restarted at exactly the same instant the
    // spectrum is committed.
    onTrackMeasured: useCallback(
      (
        id: string,
        bands10: number[],
        seconds: number,
        key: number | null,
        keyConfidence: number,
        bpm: number | null,
        bpmConfidence: number,
      ) => {
        const tap = loudnessTapRef.current;
        // A learning run measures loudness over its middle slice only; the
        // meter would also have heard the intro and outro.
        const lufs = learnLufsRef.current !== undefined
          ? learnLufsRef.current
          : tap ? tap.meter.integratedLufs() : null;
        trackMemory.commit(
          id,
          bands10,
          seconds,
          Number.isFinite(lufs ?? NaN) ? lufs : null,
          key,
          keyConfidence,
          bpm,
          bpmConfidence,
        );
        tap?.reset();
      },
      [loudnessTapRef, trackMemory, learnLufsRef],
    ),
    effectsRef: aiEffectsRef,
    deltaRef: aiDeltaRef,
    baselineRef,
    bandFreqs: aiBandFreqs,
    onStatus: useCallback(
      (status: AiEnhancerStatus) => {
        setAiStatus(status);
        aiStatusRef.current = status;
        onMeasurementRef.current(
          status.key || status.tempo
            ? {
                key: status.key ? status.key.code : null,
                keyConfidence: status.key?.confidence ?? 0,
                bpm: status.tempo?.bpm ?? null,
                bpmConfidence: status.tempo?.confidence ?? 0,
              }
            : null,
        );
      },
      [aiStatusRef],
    ),
    onTick: (deltas, flashed) => {
      // Threshold-diff: only setState when band values have moved enough
      // to be visually distinguishable on the slider thumb.
      const last = lastDispatchedAiDeltaRef.current;
      let shouldDispatch = last.length !== deltas.length;
      if (!shouldDispatch) {
        for (let i = 0; i < deltas.length; i++) {
          if (Math.abs(deltas[i] - last[i]) > AI_DELTA_THRESHOLD_DB) {
            shouldDispatch = true;
            break;
          }
        }
      }
      if (shouldDispatch) {
        // `deltas` is the engine's reusable snapshot buffer (same ref every
        // tick) — copy here so React state gets a new identity for memo'd
        // downstream components.
        const fresh = deltas.slice();
        lastDispatchedAiDeltaRef.current = fresh;
        setAiDelta(fresh);
      }
      if (flashed.some(Boolean)) {
        // `flashed` is the engine's reusable buffer — snapshot before queuing
        // the setBandAutoActive functional update, otherwise the next tick
        // could mutate it before React processes our update.
        const flashedSnap = flashed.slice();
        setBandAutoActive((prev) => {
          const next =
            prev.length === flashedSnap.length
              ? prev.slice()
              : new Array(flashedSnap.length).fill(false);
          for (let i = 0; i < flashedSnap.length; i++) {
            if (flashedSnap[i]) next[i] = true;
          }
          return next;
        });
        for (let i = 0; i < flashedSnap.length; i++) {
          if (!flashedSnap[i]) continue;
          if (flashClearTimersRef.current[i]) window.clearTimeout(flashClearTimersRef.current[i]);
          flashClearTimersRef.current[i] = window.setTimeout(() => {
            setBandAutoActive((prev) => {
              if (!prev[i]) return prev;
              const next = prev.slice();
              next[i] = false;
              return next;
            });
          }, 520);
        }
      }
    },
  });
  // `aiHandle` is a fresh object each render (the hook returns a literal),
  // so capture its current `noteUserTouch` in a ref. Lets the setBand wrapper
  // below stay stable across renders.
  const aiNoteUserTouchRef = useRef(aiHandle.noteUserTouch);
  aiNoteUserTouchRef.current = aiHandle.noteUserTouch;
  // Stable wrapper for EqPanel.setBand. `eq.setBand` is already useCallback'd
  // in useEQ, so this useCallback truly stabilizes across renders.
  const handleSetBand = useCallback(
    (i: number, v: number) => {
      aiNoteUserTouchRef.current(i);
      eq.setBand(i, v);
    },
    [eq.setBand],
  );

  return (
    <EqPanel
      state={eq.state}
      setBand={handleSetBand}
      setPreamp={eq.setPreamp}
      setBandCount={eq.setBandCount}
      applyPreset={eq.applyPreset}
      userPresets={eq.userPresets}
      saveUserPreset={eq.saveUserPreset}
      applyUserPreset={eq.applyUserPreset}
      deleteUserPreset={eq.deleteUserPreset}
      toggleBypass={eq.toggleBypass}
      toggleBandLock={eq.toggleBandLock}
      toggleAiEnhance={eq.toggleAiEnhance}
      setAiProfile={eq.setAiProfile}
      setAiAdapt={eq.setAiAdapt}
      toggleAiEffects={eq.toggleAiEffects}
      aiStatus={aiStatus}
      toggleAiLoudnessComp={eq.toggleAiLoudnessComp}
      bandAutoActive={bandAutoActive}
      aiDelta={aiDelta}
      active={active}
      reset={eq.reset}
      playthrough={playthrough}
      togglePlaythrough={togglePlaythrough}
      playthroughDisabled={!hasSource}
      effects={effects}
      enhancerState={enhancer.state}
      setBass={enhancer.setBass}
      setMid={enhancer.setMid}
      setTreble={enhancer.setTreble}
      setVolume={enhancer.setVolume}
      setBalance={enhancer.setBalance}
      toggleEnhancerBypass={enhancer.toggleBypass}
      resetEnhancer={enhancer.reset}
      accent={accent}
      paletteId={paletteId}
      paletteOverride={paletteOverride}
      analyser={analyser}
      analyserL={analyserL}
      analyserR={analyserR}
      limiter={limiter}
    />
  );
}
