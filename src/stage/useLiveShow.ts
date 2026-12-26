import { useEffect, useRef, useState } from 'react';
import { connectFeed } from './feedClient';
import { createBeatClock, stepBeatClock } from './beatClock';
import { createSectionState, resetSections, stepSections } from './sections';
import {
  capFlash, createDirector, createFlashCap, createFlashGate, FIRE_WINDOW_S, LANES, resetDirector, resolveLanes, stepDirector,
} from './director';
import { computeFixtures, type FixtureInput } from './fixtures';
import { createMixer, handbackBeat, resetMixer, stepMixer, type MixerInput } from './mixer';
import { liveCues, pruneLive } from './perform';
import { pickPalette } from './palette';
import type { StageScene } from './scene';
import type { ShowRuntime } from './showRuntime';
import { noteTrackPosition, trackTimeAt, type TrackJump, type TrackTime } from './trackClock';
import type { Features, FeedMessage, FixtureFrame, SectionId, ShowOutput, Stage, Toggles } from './types';

// ── Constants ─────────
const MAX_FPS = 60;
/**
 * A 120 Hz display calls rAF twice per 60 Hz frame. The threshold sits under
 * one frame so a 60 Hz display's jitter never costs it a frame, and over
 * half of a 120 Hz one so it is halved.
 */
const MIN_FRAME_MS = 1000 / MAX_FPS - 2;
/** A frame after a stall (a hidden window) must not move the show by the whole stall. */
const MAX_DT_S = 0.1;
const NO_FRAME_IDLE_MS = 1000;
const QUIET_IDLE_MS = 2000;
const QUIET_LEVEL = 0.02;
const HUD_INTERVAL_MS = 250;
const ZERO_FEATURES: Features = { kick: 0, bass: 0, hats: 0, vocals: 0, level: 0 };
const NO_SPECTRUM: number[] = [];

export interface LiveShowState {
  section: SectionId | 'idle';
  /**
   * Null until the feed has sent a tempo since the last track change. The
   * beat clock runs at its 120 default before that, and the HUD showed it as
   * if measured: for the detector's 14 s warm-up, on every track.
   */
  bpm: number | null;
  locked: boolean;
  track: { title: string; artist: string } | null;
  waiting: boolean;
  /** The pads with a cue lighting something now, from its start to its hand back. */
  padsLive: readonly string[];
  /** Where the song is, refreshed with the 4 Hz HUD tick. Null until the feed has sent a position. */
  time: TrackTime | null;
}

const NO_PADS: readonly string[] = [];
const START: LiveShowState = { section: 'idle', bpm: null, locked: false, track: null, waiting: true, padsLive: NO_PADS, time: null };

/** The pad ids `rt` has lit at `beat`, for the HUD tick: 4 Hz, so the array is not a per-frame cost. */
function padsLit(rt: ShowRuntime, beat: number): readonly string[] {
  let out: string[] | null = null;
  for (const c of liveCues(rt.live)) {
    if (c.padId === null || c.startBeat > beat || beat >= handbackBeat(c.endBeat)) continue;
    if (out === null) out = [];
    if (!out.includes(c.padId)) out.push(c.padId);
  }
  return out ?? NO_PADS;
}

const samePads = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * Runs the show: the feed in, the pure show modules in the middle, the scene
 * and every output on the way out. The `outputs` loop at the end of each frame
 * is the seam a DMX or laser output plugs into (spec D10); each gets the same
 * frame the preview just drew.
 */
export function useLiveShow(
  scene: StageScene | null,
  stage: Stage,
  toggles: Toggles,
  outputs: readonly ShowOutput[],
  rt: ShowRuntime,
): LiveShowState {
  // Read by the loop through refs so a slider drag or a toggle never restarts it.
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const togglesRef = useRef(toggles);
  togglesRef.current = toggles;
  const outputsRef = useRef(outputs);
  outputsRef.current = outputs;
  const rtRef = useRef(rt);
  rtRef.current = rt;

  const [hud, setHud] = useState<LiveShowState>(START);
  const hudRef = useRef<LiveShowState>(START);
  const live = useRef({
    section: 'idle' as SectionId | 'idle',
    bpm: null as number | null,
    locked: false,
    title: '',
    artist: '',
    hasTrack: false,
    waiting: true,
  });

  // The scene's structure follows the stage, but not its haze: the slider
  // edits `stage.haze` by making a new stage object with the same items, and
  // rebuilding the rig 60 times a second while it drags would be the cost.
  useEffect(() => {
    scene?.setStage(stage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, stage.id, stage.items, stage.room]);

  useEffect(() => {
    if (!scene) return;
    // ── Feed state ─────────
    let features: Features = ZERO_FEATURES;
    let spectrum: number[] = NO_SPECTRUM;
    let feedBpm: number | null = null;
    /** Whether a tempo has arrived since the last track change. */
    let bpmHeard = false;
    let lastAudioMs = -Infinity;
    let quietSinceMs = -1;
    let trackId: string | null | undefined;
    let key: string | null = null;
    let album: string[] | null = null;
    let paletteDirty = true;
    let paletteStage: Stage | null = null;
    let palette = pickPalette({ key: null, album: null, stagePal: stageRef.current.pal });

    // ── Show state ─────────
    const clock = createBeatClock();
    const sections = createSectionState();
    const director = createDirector();
    const dIn = { tS: 0, beat: 0, bpm: 120, section: 'idle' as SectionId | 'idle', startBeat: 0, dropIndex: 0, fullStrobe: false };
    const mixer = createMixer({ lanes: LANES, resolveLanes, capFlash, createFlashCap, createFlashGate, fireWindowS: FIRE_WINDOW_S });
    const mIn: MixerInput = {
      tS: 0, beat: 0, bpm: 120, ai: null as unknown as MixerInput['ai'], cues: [], modes: rtRef.current.modes, fullStrobe: false,
    };
    /** Item flash caps are keyed by the rig's ids, so another stage starts them afresh. */
    let mixStageId = stageRef.current.id;
    // One frame, refilled every time: Freeze reads its own previous beat from it.
    let frame: FixtureFrame | undefined;
    const fIn: FixtureInput = {
      tS: 0, beat: 0, bpm: 120, features: ZERO_FEATURES,
      lanes: null as unknown as FixtureInput['lanes'], palette, toggles: togglesRef.current,
    };
    const view = { features: ZERO_FEATURES, spectrum: NO_SPECTRUM, palette, toggles: togglesRef.current };

    const onMessage = (m: FeedMessage): void => {
      const now = performance.now();
      if (m.kind === 'audio') {
        features = m.features;
        spectrum = m.spectrum;
        feedBpm = m.bpm;
        if (m.bpm !== null && m.bpm > 0) bpmHeard = true;
        lastAudioMs = now;
        if (m.features.level < QUIET_LEVEL) {
          if (quietSinceMs < 0) quietSinceMs = now;
        } else quietSinceMs = -1;
        return;
      }
      if (m.kind === 'position') {
        const j = noteTrackPosition(rtRef.current.track, m, Date.now());
        if (j.kind !== 'none') rtRef.current.jumps.push(j);
        return;
      }
      if (trackId !== m.id) {
        // Old cues and the CO2 cooldown are in the old track's beats; kept,
        // they would outrank the new section's cues and block its first drop.
        resetSections(sections);
        resetDirector(director);
        // The mixer's flash beats are the old track's too: kept, a pad strobe
        // stays dark until the new track's beat passes the old one's last flash.
        resetMixer(mixer);
        trackId = m.id;
        bpmHeard = false;
      }
      key = m.key;
      album = m.palette;
      paletteDirty = true;
      scene.setTrackText(m.title, m.artist);
      live.current.title = m.title;
      live.current.artist = m.artist;
      live.current.hasTrack = m.title !== '' || m.artist !== '';
    };
    // The one consumer of the port in this window: a second would overwrite its onmessage.
    const offFeed = connectFeed(onMessage);

    // ── Frame ─────────
    let raf = 0;
    /** Preallocated: the loop copies the runtime's jumps into it and empties theirs, so no frame allocates. */
    const frameJumps: TrackJump[] = [];
    let lastFrameMs = -Infinity;
    let prevMs = 0;
    const frameFn = (nowMs: number): void => {
      raf = 0;
      // A hidden page throttles rAF to nothing; the visibility listener restarts the loop.
      if (document.visibilityState !== 'visible') return;
      raf = requestAnimationFrame(frameFn);
      if (nowMs - lastFrameMs < MIN_FRAME_MS) return;
      const dtS = lastFrameMs === -Infinity ? 0 : Math.min(MAX_DT_S, (nowMs - prevMs) / 1000);
      lastFrameMs = prevMs = nowMs;

      const stg = stageRef.current;
      const T = togglesRef.current;
      const tS = nowMs / 1000;
      const sinceAudio = performance.now() - lastAudioMs;
      const idle = sinceAudio > NO_FRAME_IDLE_MS || (quietSinceMs >= 0 && performance.now() - quietSinceMs > QUIET_IDLE_MS);

      if (paletteDirty || paletteStage !== stg) {
        paletteDirty = false;
        paletteStage = stg;
        palette = pickPalette({ key, album, stagePal: stg.pal });
      }
      const F = idle ? ZERO_FEATURES : features;
      const clk = stepBeatClock(clock, tS, F.kick, idle ? null : feedBpm);
      let section: SectionId | 'idle' = 'idle';
      dIn.startBeat = 0;
      dIn.dropIndex = 0;
      if (!idle) {
        const sec = stepSections(sections, tS, clk.beat, F);
        section = sec.section;
        dIn.startBeat = sec.startBeat;
        dIn.dropIndex = sec.dropIndex;
      }
      dIn.tS = tS;
      dIn.beat = clk.beat;
      dIn.bpm = clk.bpm;
      dIn.section = section;
      dIn.fullStrobe = T.fullStrobe;
      const ai = stepDirector(director, dIn);

      // Handlers quantize against this, so a press lands on the beat this frame shows.
      const R = rtRef.current;
      // Tasks that replay against the song read `frameJumps`, in order, each frame.
      frameJumps.length = 0;
      for (let i = 0; i < R.jumps.length; i++) frameJumps.push(R.jumps[i]);
      R.jumps.length = 0;
      R.now.tS = tS;
      R.now.beat = clk.beat;
      R.now.bpm = clk.bpm;
      if (stg.id !== mixStageId) {
        mixStageId = stg.id;
        resetMixer(mixer);
      }
      mIn.tS = tS;
      mIn.beat = clk.beat;
      mIn.bpm = clk.bpm;
      mIn.ai = ai;
      // Read every frame: pruneLive replaces the array the last frame saw.
      mIn.cues = liveCues(R.live);
      mIn.modes = R.modes;
      mIn.fullStrobe = T.fullStrobe;
      const mixed = stepMixer(mixer, mIn);

      fIn.tS = tS;
      fIn.beat = clk.beat;
      fIn.bpm = clk.bpm;
      fIn.features = F;
      fIn.lanes = mixed.lanes;
      fIn.overrides = mixed.overrides;
      fIn.palette = palette;
      fIn.toggles = T;
      frame = computeFixtures(stg, fIn, frame);

      view.features = F;
      view.spectrum = idle ? NO_SPECTRUM : spectrum;
      view.palette = palette;
      view.toggles = T;
      scene.render(frame, view, dtS);
      const outs = outputsRef.current;
      for (let i = 0; i < outs.length; i++) outs[i].send(frame, stg);

      const L = live.current;
      L.section = section;
      L.bpm = bpmHeard ? clk.bpm : null;
      L.locked = clk.locked;
      L.waiting = idle;
    };
    const start = (): void => {
      if (raf === 0 && document.visibilityState === 'visible') {
        lastFrameMs = -Infinity;
        raf = requestAnimationFrame(frameFn);
      }
    };
    document.addEventListener('visibilitychange', start);
    start();

    // The HUD state is published at 4 Hz: a number that changes 60 times a
    // second is unreadable, and re-rendering React that often costs frames.
    const hudTimer = window.setInterval(() => {
      const L = live.current;
      const prev = hudRef.current;
      const R = rtRef.current;
      // Here rather than in the frame: pruning builds a new array, and 4 Hz
      // keeps the list short enough without allocating sixty times a second.
      pruneLive(R.live, R.now.beat);
      const padsLive = padsLit(R, R.now.beat);
      const bpm = L.bpm === null ? null : Math.round(L.bpm);
      const track = L.hasTrack ? { title: L.title, artist: L.artist } : null;
      const time = trackTimeAt(R.track, Date.now());
      // The HUD shows whole seconds, so only a change of second (or of play state) is a new state.
      if (
        prev.time?.trackId === time?.trackId && Math.floor((prev.time?.positionMs ?? -1) / 1000) === Math.floor((time?.positionMs ?? -1) / 1000) &&
        prev.time?.isPlaying === time?.isPlaying && prev.time?.durationMs === time?.durationMs &&
        prev.section === L.section && prev.bpm === bpm && prev.locked === L.locked && prev.waiting === L.waiting &&
        prev.track?.title === track?.title && prev.track?.artist === track?.artist && samePads(prev.padsLive, padsLive)
      ) return;
      const next: LiveShowState = { section: L.section, bpm, locked: L.locked, track, waiting: L.waiting, padsLive, time };
      hudRef.current = next;
      setHud(next);
    }, HUD_INTERVAL_MS);

    return () => {
      offFeed();
      document.removeEventListener('visibilitychange', start);
      if (raf !== 0) cancelAnimationFrame(raf);
      window.clearInterval(hudTimer);
    };
  }, [scene]);

  return hud;
}
