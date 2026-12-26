import { useEffect, useRef, useState } from 'react';
import { connectFeed } from './feedClient';
import { createBeatClock, stepBeatClock } from './beatClock';
import { createSectionState, resetSections, stepSections } from './sections';
import {
  capFlash, createDirector, createFlashCap, createFlashGate, FIRE_WINDOW_S, LANES, resetDirector, resolveLanes, stepDirector,
} from './director';
import { computeFixtures, type FixtureInput } from './fixtures';
import { createMixer, handbackBeat, resetMixer, resolveTarget, SHOT_BEATS, stepMixer, type MixerInput } from './mixer';
import { createLive, liveCues, pruneLive } from './perform';
import { pickPalette } from './palette';
import { recorderJump, spansActiveAt, stepReplay, type ReplayConfig, type ReplaySpan } from './replay';
import type { StageScene } from './scene';
import { mergeLearned, stopRecording, type ShowRuntime } from './showRuntime';
import { createSongMap, stepSongMap } from './songMap';
import { activeTake, SHOT_WINDOW_MS, takeMatches } from './songs';
import type { SongsApi } from './songStore';
import { noteTrackPosition, SEEK_THRESHOLD_MS, trackTimeAt, type TrackJump, type TrackTime } from './trackClock';
import type { ActiveCue, Features, FeedMessage, FixtureFrame, LaneId, SectionId, ShowOutput, SongDoc, Stage, Take, Toggles } from './types';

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
/** The numbers replay.ts cannot import: it is import-free so check:stage can run it. */
const REPLAY_CFG: ReplayConfig = { seekThresholdMs: SEEK_THRESHOLD_MS, shotWindowMs: SHOT_WINDOW_MS };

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
  /** A take is armed. */
  recording: boolean;
  /** The pads the song's take is playing now, from a span's start to its hand back. */
  padsReplay: readonly string[];
  /** The lanes a cue the AI wrote into the take is playing now: it has no pad of its own. */
  lanesReplay: readonly LaneId[];
  /** The take replaying for this song, or null with none. */
  take: { name: string } | null;
  /** Why the song's active take is not playing: it was recorded against another length of the track. */
  takeBlocked: 'version' | null;
  /** The armed take has 4000 events and refuses more. */
  takeFull: boolean;
}

const NO_PADS: readonly string[] = [];
const NO_LANES: readonly LaneId[] = [];
const START: LiveShowState = {
  section: 'idle', bpm: null, locked: false, track: null, waiting: true, padsLive: NO_PADS, time: null,
  recording: false, padsReplay: NO_PADS, lanesReplay: NO_LANES, take: null, takeBlocked: null, takeFull: false,
};

/** The pad ids `cues` light at `beat`, for the HUD tick: 4 Hz, so the array is not a per-frame cost. */
function padsLit(cues: readonly ActiveCue[], beat: number): readonly string[] {
  let out: string[] | null = null;
  for (const c of cues) {
    if (c.padId === null || c.startBeat > beat || beat >= handbackBeat(c.endBeat)) continue;
    if (out === null) out = [];
    if (!out.includes(c.padId)) out.push(c.padId);
  }
  return out ?? NO_PADS;
}

/**
 * The lanes that pad-less cues in `cues` light at `beat`: the ones Write AI
 * cues baked, which name no pad. Without them a take the AI wrote drives the
 * rig while the grid shows nothing, and a person can't see which lanes it holds.
 */
function lanesLit(cues: readonly ActiveCue[], beat: number): readonly LaneId[] {
  let out: LaneId[] | null = null;
  for (const c of cues) {
    if (c.padId !== null || c.startBeat > beat || beat >= handbackBeat(c.endBeat)) continue;
    if (out === null) out = [];
    if (!out.includes(c.lane)) out.push(c.lane);
  }
  return out ?? NO_LANES;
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
  songs: SongsApi,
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
  const songsRef = useRef(songs);
  songsRef.current = songs;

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
    /** The last track message's id, title and artist: the position message carries only the id. */
    let msgTrackId: string | null = null;
    let msgTitle = '';
    let msgArtist = '';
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
      msgTrackId = m.id;
      msgTitle = m.title;
      msgArtist = m.artist;
      scene.setTrackText(m.title, m.artist);
      live.current.title = m.title;
      live.current.artist = m.artist;
      live.current.hasTrack = m.title !== '' || m.artist !== '';
    };
    // The one consumer of the port in this window: a second would overwrite its onmessage.
    const offFeed = connectFeed(onMessage);

    // ── Take state ─────────
    /** The take's cues, apart from the pads' so the grid can tell played from replayed; pruned with the HUD tick. */
    const takeLive = createLive();
    /** Replayed spans still running, by span id, for their `end` to close. Shots never wait for one. */
    const takeOpen = new Map<string, ActiveCue>();
    /** Pads and take, refilled every frame for the mixer: one array, no allocation. */
    const mixCues: ActiveCue[] = [];
    // What `rt.take` was worked out from; it is worked out again only when one changes.
    let takeDoc: SongDoc | null | undefined;
    let takeDurMs = -1;
    let takeHidden = false;
    let takeBlocked: 'version' | null = null;

    /**
     * A take's span as a cue, begun at the beat it started, which a seek or a
     * preview can put well behind `beat`. Replay and the preview share it, so
     * a previewed cue looks exactly as the replayed one will.
     */
    const takeCue = (x: ReplaySpan, stg: Stage, positionMs: number, beat: number, bpm: number): ActiveCue => {
      const startBeat = beat - (positionMs - x.startMs) * bpm / 60000;
      return {
        key: x.span, source: 'take', padId: x.cue.padId, lane: x.cue.target.lane,
        itemIds: resolveTarget(stg, x.cue.target, LANES), look: x.cue.look, shot: x.shot, startBeat,
        // A shot has no `off`: without its own end, one on a state lane would win Mix forever.
        endBeat: x.shot ? startBeat + SHOT_BEATS : Infinity,
      };
    };

    // ── Preview ─────────
    /**
     * What the take shows at `rt.previewMs`, standing in for the replay's cues
     * while the song is paused. Rebuilt only when the time, the take or the
     * stage changes, so a held preview allocates nothing per frame, and a shot
     * in it fires once rather than every frame.
     */
    const previewCues: ActiveCue[] = [];
    let previewAt: number | null = null;
    let previewTake: Take | null = null;
    let previewStage: Stage | null = null;
    /** Read by the HUD tick too, so the pads ring what the stage shows. */
    let previewing = false;

    // ── Learner state ─────────
    /** The learner's input, refilled every frame. */
    const lIn = {
      tS: 0, trackMs: 0, isPlaying: false, beat: 0, bpm: 120, locked: false, section: 'idle' as SectionId | 'idle', startBeat: 0,
    };
    /**
     * Where listening began, for a learner started mid-track: Learn turned
     * on, or a blocked take swapped for one that plays. No track jump comes
     * for it, and a learner only counts from one, so it would wait for the
     * next track and learn nothing from this one.
     */
    const learnFrom = { kind: 'track' as const, prevId: null as string | null, prevEnded: false, toMs: 0 };
    const learnFromJumps: readonly TrackJump[] = [learnFrom];
    /** The learner's newest boundary at the last save, by identity: a new one is a new section to save. */
    let lastBoundary: object | null = null;

    /** The playing track's meta, replaced only when the feed says something new about it, so no frame allocates one. */
    const syncMeta = (R: ShowRuntime): void => {
      const tr = R.track, id = tr.heard ? tr.trackId : null, m = R.meta;
      if (id === null) {
        R.meta = null;
        return;
      }
      const title = msgTrackId === id ? msgTitle : '', artist = msgTrackId === id ? msgArtist : '';
      if (m && m.trackId === id && m.durationMs === tr.durationMs && m.title === title && m.artist === artist) return;
      R.meta = { trackId: id, title, artist, durationMs: tr.durationMs };
    };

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

      // ── Record and replay ─────────
      const songsApi = songsRef.current;
      let newTrack = false;
      for (let i = 0; i < frameJumps.length; i++) {
        const j = frameJumps[i];
        if (j.kind === 'seek') recorderJump(R.recorder, j);
        else if (j.kind === 'track') {
          // Before `meta` moves on: the take belongs to the track it was
          // played over, and ends where that track was last seen.
          stopRecording(R, songsApi, R.lastPositionMs);
          // The same for what was learned since the last section. A repeat-one
          // restart is a new listen too, with a learner of its own.
          mergeLearned(R, songsApi);
          R.learner = null;
          newTrack = true;
        }
      }
      syncMeta(R);
      if (newTrack && R.meta) songsApi.touch(R.meta);
      const pos = R.track.heard ? trackTimeAt(R.track, Date.now()) : null;
      // Worked out before stepping, so a take saved by the jump above (repeat-one
      // while recording) is passed on the same step as the jump that brought it.
      const doc = R.meta ? songsApi.doc(R.meta.trackId) : null;
      const durMs = pos?.durationMs ?? 0;
      const hidden = R.recording && R.recorder.run.kind === 'armed' && R.recorder.run.mode === 'replace';
      if (doc !== takeDoc || durMs !== takeDurMs || hidden !== takeHidden) {
        takeDoc = doc;
        takeDurMs = durMs;
        takeHidden = hidden;
        const active = doc ? activeTake(doc) : null;
        // A take recorded against another length would replay out of time: a relinked id or a remaster.
        takeBlocked = active && doc && !takeMatches(doc, durMs) ? 'version' : null;
        R.take = active && !takeBlocked && !hidden ? active : null;
      }

      // ── Learn ─────────
      // Not while the song's take is blocked: that take was made on another
      // version, the song's grid and sections are that version's, and this
      // one's would be saved over them, putting the take out of time for good.
      if (R.learn && R.meta && pos && takeBlocked === null) {
        let jumps: readonly TrackJump[] = frameJumps;
        if (R.learner === null || R.learner.trackId !== R.meta.trackId) {
          R.learner = createSongMap(R.meta.trackId);
          lastBoundary = null;
          if (!newTrack) {
            learnFrom.toMs = pos.positionMs;
            jumps = learnFromJumps;
          }
        }
        // Stepped through idle frames too, as section 'idle': that is how a
        // silence breaks what was heard, and a track jump that lands in one
        // must still reach the learner or it waits for the next track.
        lIn.tS = tS;
        lIn.trackMs = pos.positionMs;
        lIn.isPlaying = pos.isPlaying;
        lIn.beat = clk.beat;
        lIn.bpm = clk.bpm;
        lIn.locked = clk.locked;
        lIn.section = section;
        lIn.startBeat = dIn.startBeat;
        stepSongMap(R.learner, lIn, jumps);
        const b = R.learner.sections, last = b.length > 0 ? b[b.length - 1] : null;
        if (last !== lastBoundary) {
          lastBoundary = last;
          if (last !== null) mergeLearned(R, songsApi);
        }
      } else {
        // Learn off, no song, or a blocked take: dropped unsaved, as Learn off promises.
        R.learner = null;
      }
      if (pos) {
        const step = stepReplay(R.replay, R.take, pos, frameJumps, REPLAY_CFG);
        // Ends first: a span ended and started again in one step (repeat-one) keeps running.
        for (let i = 0; i < step.ends.length; i++) {
          const c = takeOpen.get(step.ends[i]);
          if (c === undefined) continue;
          c.endBeat = clk.beat;
          takeOpen.delete(step.ends[i]);
        }
        for (let i = 0; i < step.starts.length; i++) {
          const x = step.starts[i];
          const c = takeCue(x, stg, pos.positionMs, clk.beat, clk.bpm);
          takeLive.cues.push(c);
          if (!x.shot) takeOpen.set(x.span, c);
        }
        R.lastPositionMs = pos.positionMs;
      }
      // Playing ends a preview: the song is the clock again. So does losing the song.
      if (R.previewMs !== null && (!pos || pos.isPlaying)) R.previewMs = null;
      previewing = R.previewMs !== null;
      if (!previewing) {
        // Forgotten, so the same time previewed again later starts afresh and fires its shots.
        previewAt = null;
        previewTake = null;
      } else if (R.previewMs !== previewAt || R.take !== previewTake || stg !== previewStage) {
        const at = R.previewMs!;
        previewAt = at;
        previewTake = R.take;
        previewStage = stg;
        previewCues.length = 0;
        if (R.take) {
          const xs = spansActiveAt(R.take, at, SHOT_WINDOW_MS);
          for (let i = 0; i < xs.length; i++) previewCues.push(takeCue(xs[i], stg, at, clk.beat, clk.bpm));
        }
      }

      mIn.tS = tS;
      mIn.beat = clk.beat;
      mIn.bpm = clk.bpm;
      mIn.ai = ai;
      // Read every frame: pruneLive replaces the arrays the last frame saw.
      const lc = liveCues(R.live), tc = previewing ? previewCues : takeLive.cues;
      mixCues.length = 0;
      for (let i = 0; i < lc.length; i++) mixCues.push(lc[i]);
      for (let i = 0; i < tc.length; i++) mixCues.push(tc[i]);
      mIn.cues = mixCues;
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
      pruneLive(takeLive, R.now.beat);
      const padsLive = padsLit(liveCues(R.live), R.now.beat);
      const padsReplay = padsLit(previewing ? previewCues : takeLive.cues, R.now.beat);
      const lanesReplay = lanesLit(previewing ? previewCues : takeLive.cues, R.now.beat);
      const bpm = L.bpm === null ? null : Math.round(L.bpm);
      const track = L.hasTrack ? { title: L.title, artist: L.artist } : null;
      const time = trackTimeAt(R.track, Date.now());
      const takeName = R.take?.name ?? null;
      const takeFull = R.recording && R.recFull;
      // The HUD shows whole seconds, so only a change of second (or of play state) is a new state.
      if (
        prev.time?.trackId === time?.trackId && Math.floor((prev.time?.positionMs ?? -1) / 1000) === Math.floor((time?.positionMs ?? -1) / 1000) &&
        prev.time?.isPlaying === time?.isPlaying && prev.time?.durationMs === time?.durationMs &&
        prev.section === L.section && prev.bpm === bpm && prev.locked === L.locked && prev.waiting === L.waiting &&
        prev.track?.title === track?.title && prev.track?.artist === track?.artist && samePads(prev.padsLive, padsLive) &&
        prev.recording === R.recording && samePads(prev.padsReplay, padsReplay) && samePads(prev.lanesReplay, lanesReplay) &&
        (prev.take?.name ?? null) === takeName &&
        prev.takeBlocked === takeBlocked && prev.takeFull === takeFull
      ) return;
      const next: LiveShowState = {
        section: L.section, bpm, locked: L.locked, track, waiting: L.waiting, padsLive, time,
        recording: R.recording, padsReplay, lanesReplay, take: takeName === null ? null : { name: takeName }, takeBlocked, takeFull,
      };
      hudRef.current = next;
      setHud(next);
    }, HUD_INTERVAL_MS);

    // A reload or a closed window keeps what this listen learned since its
    // last section. Flushed here rather than left to the store's own pagehide
    // listener, which the browser may call first.
    const onPageHide = (): void => {
      mergeLearned(rtRef.current, songsRef.current);
      songsRef.current.flush();
    };
    window.addEventListener('pagehide', onPageHide);

    return () => {
      offFeed();
      document.removeEventListener('visibilitychange', start);
      window.removeEventListener('pagehide', onPageHide);
      if (raf !== 0) cancelAnimationFrame(raf);
      window.clearInterval(hudTimer);
      // The next run starts a new beat clock and section detector, and a
      // learner kept across would read their restart as a section boundary.
      mergeLearned(rtRef.current, songsRef.current);
      rtRef.current.learner = null;
    };
  }, [scene]);

  return hud;
}
