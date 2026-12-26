import { CO2_COOLDOWN_BEATS, LANES, sectionCues } from './director';
import { cueToLook } from './mixer';
import { createLive, LANE_COLORS, type LiveState } from './perform';
import { armRecorder, createRecorder, createReplay, recordEdges, stopRecorder, type RecorderMode, type RecorderState, type ReplayState } from './replay';
import { normalizeEvents, trackBeat } from './songs';
import { bakeAiTake, songMapResult, type BakeAi, type SongMapState } from './songMap';
import type { SongsApi } from './songStore';
import { createTrackClock, trackTimeAt, type TrackClockState, type TrackJump } from './trackClock';
import type { LaneId, LaneModes, PadEdge, SongDoc, SongGrid, SongMeta, Take } from './types';

// ── Constants ─────────
const LANE_IDS = LANES.map((l) => l.id);
/** What the bake needs from the director, the mixer and the pads: songMap.ts is import-free and cannot reach them. */
const BAKE_AI: BakeAi = {
  sectionCues,
  cueToLook,
  hitLanes: new Set(LANES.filter((l) => l.hit).map((l) => l.id)),
  co2CooldownBeats: CO2_COOLDOWN_BEATS,
  laneNames: Object.fromEntries(LANES.map((l) => [l.id, l.name])) as Record<LaneId, string>,
  laneColors: LANE_COLORS,
};

/**
 * What the frame loop and the person's hands share, one per Stage window. It
 * is a plain mutable object, not React state: the loop writes `now` sixty
 * times a second, and a key handler must read the beat of the frame it lands
 * on to quantize, not the beat of the last render.
 */
export interface ShowRuntime {
  /** Written by the frame loop every frame; read by handlers to quantize a press. */
  now: { tS: number; beat: number; bpm: number };
  /** The pads that are on, or waiting for their quantized start. */
  live: LiveState;
  /** Mirrors the perform store's modes, so the loop reads them without a render. */
  modes: LaneModes;
  /** Mirrors the perform store's Learn while it plays, for the same reason. */
  learn: boolean;
  /**
   * What this listen to the playing track has taught so far. The loop starts
   * one for each track and steps it while Learn is on and the song's take is
   * not blocked; null otherwise. Dropped unsaved when Learn goes off.
   */
  learner: SongMapState | null;
  /** Every non-empty batch of pad edges, for a recorder. Null while nothing listens. */
  onEdges: ((e: readonly PadEdge[]) => void) | null;
  /** Where the song is, from the feed's position messages. */
  track: TrackClockState;
  /** Every seek and track change the feed handler saw, in order; the frame loop drains it once a frame. */
  jumps: TrackJump[];
  /** The take replaying against the song's clock, stepped once a frame. */
  replay: ReplayState;
  recorder: RecorderState;
  /**
   * What `replay` plays: the song's active take, set by the loop. Null with no
   * take, while a Replace take records over it, or when its song's length
   * does not match the track playing (a relinked id or a remaster).
   */
  take: Take | null;
  /** Whether a take is armed. The HUD and the Record button read it. */
  recording: boolean;
  /** The playing track as the feed describes it; null with no track id. */
  meta: SongMeta | null;
  /**
   * The song position the loop last read. A `track` jump re-anchors the clock
   * on the new track before the loop sees it, so the take being stopped by it
   * ends here, on the track it was recorded on.
   */
  lastPositionMs: number;
  /** The grid the armed take's beats are written on; null while idle. */
  recGrid: SongGrid | null;
  /** The armed take has hit 4000 events and refuses new presses. */
  recFull: boolean;
  /**
   * A song time the timeline is previewing, set by a click on its ruler while
   * the song is paused. The loop shows the take there instead of where the
   * song stopped; it clears this when the song plays, and the dock when it closes.
   */
  previewMs: number | null;
}

export function createShowRuntime(): ShowRuntime {
  const modes = {} as LaneModes;
  for (const l of LANES) modes[l.id] = 'mix';
  return {
    now: { tS: 0, beat: 0, bpm: 120 }, live: createLive(), modes, learn: true, learner: null, onEdges: null, track: createTrackClock(), jumps: [],
    replay: createReplay(), recorder: createRecorder(), take: null, recording: false, meta: null, lastPositionMs: 0,
    recGrid: null, recFull: false, previewMs: null,
  };
}

// ── Recording ─────────
/** Whether Record can arm now: it needs a track id to keep the take under, and a length to clamp it to. */
export function canRecord(rt: ShowRuntime, nowMs: number): boolean {
  const t = trackTimeAt(rt.track, nowMs);
  return t !== null && t.trackId !== null && t.durationMs > 0 && rt.meta?.trackId === t.trackId;
}

/**
 * The grid the live beat clock is on, in song time: its tempo, and the song
 * time of its beat lines, folded into one beat. Used when the song has no
 * grid of its own yet, so the beats a take records match what was on screen.
 */
function clockGrid(positionMs: number, beat: number, bpm: number): SongGrid {
  const beatLenMs = 60000 / bpm;
  const phase = positionMs - (beat - Math.floor(beat)) * beatLenMs;
  return { bpm, beatPhaseMs: ((phase % beatLenMs) + beatLenMs) % beatLenMs };
}

let takeSeq = 0;

/**
 * The highest N among takes named "Take N", or 0. Numbered past it rather
 * than by count: after deleting Take 1 of two, a count names the next one a
 * second "Take 2", and the take list cannot tell them apart.
 */
function lastTakeNumber(takes: readonly Take[]): number {
  let n = 0;
  for (const t of takes) {
    const m = /^Take (\d+)$/.exec(t.name);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return n;
}

/**
 * A new take's id and name, as Record makes them: an id none of the song's
 * takes has, and "Take N" past the highest N. The timeline uses it too, for a
 * first cue added to a song that has no take.
 */
export function newTakeIdentity(doc: SongDoc | null, nowMs: number): { id: string; name: string } {
  const taken = new Set(doc?.takes.map((x) => x.id) ?? []);
  let id: string;
  do id = `take-${nowMs.toString(36)}-${(++takeSeq).toString(36)}`; while (taken.has(id));
  return { id, name: `Take ${lastTakeNumber(doc?.takes ?? []) + 1}` };
}

/**
 * Arms a take for the playing song. Replace starts empty and the old take
 * stops playing while it records; Add starts from the take that is playing
 * and keeps playing it. Returns false when there is nothing to record against.
 */
export function startRecording(rt: ShowRuntime, songs: SongsApi, mode: RecorderMode, nowMs: number): boolean {
  if (rt.recording || !canRecord(rt, nowMs) || !rt.meta) return false;
  const t = trackTimeAt(rt.track, nowMs)!;
  const doc = songs.doc(rt.meta.trackId);
  const grid = doc && doc.bpm !== null && doc.beatPhaseMs !== null
    ? { bpm: doc.bpm, beatPhaseMs: doc.beatPhaseMs }
    : clockGrid(t.positionMs, rt.now.beat, rt.now.bpm);
  const { id, name } = newTakeIdentity(doc, nowMs);
  // Add records over the take you can hear; one that is not playing (none, or
  // another version's) is nothing to add to, so it starts empty like Replace.
  armRecorder(rt.recorder, mode, mode === 'overdub' ? rt.take : null, id, name, nowMs);
  rt.recording = true;
  rt.recGrid = grid;
  rt.recFull = false;
  return true;
}

/**
 * Closes what is still held at `positionMs` and saves the take under `rt.meta`.
 * The caller picks the position: a track change passes the last one read on
 * the old track, since the clock has already moved to the new one.
 */
export function stopRecording(rt: ShowRuntime, songs: SongsApi, positionMs: number): void {
  if (!rt.recording) return;
  const meta = rt.meta, grid = rt.recGrid;
  const take = stopRecorder(rt.recorder, positionMs, meta?.durationMs ?? 0, { normalizeEvents, laneIds: LANE_IDS });
  rt.recording = false;
  rt.recGrid = null;
  rt.recFull = false;
  if (take && meta && grid) songs.saveTake(meta, take, grid);
}

/** `rt.onEdges` while a take is armed: each edge lands at its song time, quantized offset included. */
export function recordPadEdges(rt: ShowRuntime, edges: readonly PadEdge[], nowMs: number): void {
  const grid = rt.recGrid;
  if (!rt.recording || !grid) return;
  const t = trackTimeAt(rt.track, nowMs);
  if (!t) return;
  const r = recordEdges(rt.recorder, edges, {
    positionMs: t.positionMs, beatNow: rt.now.beat, bpm: rt.now.bpm,
    beatOf: (tMs) => trackBeat(tMs, grid.bpm, grid.beatPhaseMs),
  });
  if (r === 'full') rt.recFull = true;
}

// ── Learning ─────────
/**
 * Saves what the learner has heard into its song. The loop picks the moment:
 * a new section, a track change (before `meta` moves on, so the listen lands
 * on the song it was heard on) and pagehide. Never every frame: each save is
 * a new store and a render of everything that reads it.
 */
export function mergeLearned(rt: ShowRuntime, songs: SongsApi): void {
  const l = rt.learner, meta = rt.meta;
  // A learner left over from another track would write its sections into this one.
  if (!l || !meta || l.trackId !== meta.trackId) return;
  const r = songMapResult(l);
  if (r) songs.mergeMap(meta, r);
}

/**
 * Bakes the AI's show for `doc` into a new take and makes it the song's
 * active one, on the song's own grid. Null, and nothing saved, while the
 * song has no grid or no sections: there is nothing to bake against.
 */
export function writeAiCues(songs: SongsApi, meta: SongMeta, doc: SongDoc, nowMs: number): Take | null {
  if (doc.bpm === null || doc.beatPhaseMs === null) return null;
  const take = bakeAiTake(doc, BAKE_AI, { takeId: newTakeIdentity(doc, nowMs).id, nowMs });
  if (take) songs.saveTake(meta, take, { bpm: doc.bpm, beatPhaseMs: doc.beatPhaseMs });
  return take;
}
