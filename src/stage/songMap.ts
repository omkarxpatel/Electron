// The song map: a track's tempo, beat phase and sections, learned while it
// plays, and the AI director's show for it baked into a take a person can
// start from and edit on the timeline.
// Pure and import-free (`import type` only): check:stage compiles it
// standalone under plain node, where an extensionless relative import cannot
// resolve and the module would silently drop out of the only coverage it has.
// What the bake needs from director.ts and mixer.ts comes in through `ai`.
import type { TrackJump } from './trackClock';
import type { Cue, CueLook, CueSnapshot, LaneId, SectionCuesFn, SectionId, SongDoc, SongMapResult, Take, TakeEvent } from './types';

// ── Constants ─────────
/**
 * Locked clock time, in total, before a bpm is reported. Under it the median
 * is a few seconds from wherever the clock first locked, and the grid every
 * take snaps to would come from them.
 */
export const MIN_LOCKED_S = 8;
/**
 * A track that starts playing this close to its beginning was heard from its
 * first section, so that section's start is a real boundary. Anywhere later,
 * the detector's first answer is where listening began: a Stage opened
 * mid-song would otherwise record an intro in the middle of it.
 */
const TRACK_START_MS = 1500;
/** A longer frame (a hidden window, a hitch) counts as this long, or one frame could fill MIN_LOCKED_S on its own. */
const MAX_FRAME_S = 0.1;
const MS_PER_MINUTE = 60000;
const AI_TAKE_NAME = 'AI show';

// ── Beat grid ─────────
// Copies of songs.trackBeat and songs.beatMs: beat = (tMs - beatPhaseMs) * bpm / 60000.
// `bake: on and off times equal sectionCues' beats in ms` pins them to songs.beatMs.
const gridBeat = (tMs: number, bpm: number, beatPhaseMs: number): number => (tMs - beatPhaseMs) * bpm / MS_PER_MINUTE;
const gridMs = (beat: number, bpm: number, beatPhaseMs: number): number => beat * MS_PER_MINUTE / bpm + beatPhaseMs;

// ── Learner ─────────
/**
 * `waiting`: no track jump yet, so nothing counts. `gap`: a seek, a pause or
 * silence broke what was heard, and the section the detector reports next is
 * where listening resumed, not a boundary; only a track heard from its start
 * (`fromStart`) records it. `heard`: inside one unbroken stretch of the track,
 * the last of `SongMapState.heard`.
 */
export type SongMapAt =
  | { kind: 'waiting' }
  | { kind: 'gap'; fromStart: boolean }
  | { kind: 'heard'; section: SectionId };

export interface SongMapState {
  trackId: string;
  at: SongMapAt;
  /** The last step's wall clock, for frame lengths; null before the first. */
  lastTS: number | null;
  /** Locked frames, counted by the clock's bpm on them. */
  bpmFrames: Map<number, number>;
  lockedS: number;
  /** The locked frames' beat phases, summed as unit vectors round one beat. */
  phaseX: number;
  phaseY: number;
  /** In the order heard. Those from `stretchStart` on belong to the stretch being heard now. */
  sections: { tMs: number; id: SectionId }[];
  stretchStart: number;
  /**
   * Each unbroken stretch of track time heard, in the order heard; the last is
   * the one playing while `at` is `heard`. Kept apart rather than as one span:
   * a forward seek skips the stretch between, and merging must leave it alone.
   */
  heard: { fromMs: number; toMs: number }[];
}

export function createSongMap(trackId: string): SongMapState {
  return {
    trackId, at: { kind: 'waiting' }, lastTS: null, bpmFrames: new Map(), lockedS: 0, phaseX: 0, phaseY: 0,
    sections: [], stretchStart: 0, heard: [],
  };
}

/**
 * Drops boundaries from earlier stretches that the current one has now played
 * over: the newest hearing of any part of the track wins, as in mergeSongMap.
 * Without it a seek back over a drop records that drop twice, and the bake
 * cues the real one as the song's second drop.
 */
function forgetReheard(s: SongMapState, fromMs: number, toMs: number): void {
  let w = 0;
  for (let k = 0; k < s.sections.length; k++) {
    const x = s.sections[k];
    if (k < s.stretchStart && x.tMs >= fromMs && x.tMs <= toMs) continue;
    s.sections[w++] = x;
  }
  s.stretchStart -= s.sections.length - w;
  s.sections.length = w;
}

/** A boundary heard in the current stretch, which then covers it: one at the track's start sits a moment before the first frame. */
function record(s: SongMapState, tMs: number, id: SectionId): void {
  s.sections.push({ tMs, id });
  const h = s.heard[s.heard.length - 1];
  h.fromMs = Math.min(h.fromMs, tMs);
  h.toMs = Math.max(h.toMs, tMs);
}

/**
 * One frame. `beat`, `bpm`, `locked`, `section` and `startBeat` are the live
 * clock's and section detector's; `trackMs` is the song's position. A `track`
 * jump means this track (re)started: a different track needs a new learner.
 */
export function stepSongMap(
  s: SongMapState,
  i: { tS: number; trackMs: number; isPlaying: boolean; beat: number; bpm: number; locked: boolean; section: SectionId | 'idle'; startBeat: number },
  jumps: readonly TrackJump[],
): void {
  for (const j of jumps) {
    if (j.kind === 'track') s.at = { kind: 'gap', fromStart: j.toMs < TRACK_START_MS };
    else if (j.kind === 'seek' && s.at.kind !== 'waiting') s.at = { kind: 'gap', fromStart: false };
  }
  const dtS = s.lastTS === null ? 0 : Math.min(MAX_FRAME_S, i.tS - s.lastTS);
  s.lastTS = i.tS;
  if (s.at.kind === 'waiting') return;
  if (!i.isPlaying || i.section === 'idle') {
    // The clock's beat runs on while the track does not, so a section that
    // starts in here maps to no track time: the next one waits for a change.
    if (s.at.kind === 'heard') s.at = { kind: 'gap', fromStart: false };
    return;
  }

  const beatLenMs = MS_PER_MINUTE / i.bpm;
  if (i.locked) {
    s.lockedS += dtS;
    s.bpmFrames.set(i.bpm, (s.bpmFrames.get(i.bpm) ?? 0) + 1);
    // A circular mean: a phase of 480 ms at 124 BPM sits 4 ms from the next
    // beat, and frames either side of the wrap would average to mid-beat.
    const a = 2 * Math.PI * (i.trackMs - (i.beat - Math.floor(i.beat)) * beatLenMs) / beatLenMs;
    s.phaseX += Math.cos(a);
    s.phaseY += Math.sin(a);
  }

  const startMs = i.trackMs - (i.beat - i.startBeat) * beatLenMs;
  let at = s.at;
  if (at.kind === 'gap') {
    s.stretchStart = s.sections.length;
    s.heard.push({ fromMs: i.trackMs, toMs: i.trackMs });
    // The detector's first bar can begin a moment before the track does.
    if (at.fromStart) record(s, Math.max(0, startMs), i.section);
    at = s.at = { kind: 'heard', section: i.section };
  } else if (at.kind === 'heard' && i.section !== at.section) {
    record(s, startMs, i.section);
    at.section = i.section;
  }
  const h = s.heard[s.heard.length - 1];
  h.fromMs = Math.min(h.fromMs, i.trackMs);
  h.toMs = Math.max(h.toMs, i.trackMs);
  if (s.stretchStart > 0) forgetReheard(s, h.fromMs, h.toMs);
}

/** The median of the locked frames' bpm (the two middle frames averaged). */
function medianBpm(frames: ReadonlyMap<number, number>): number {
  let n = 0;
  for (const c of frames.values()) n += c;
  const lo = Math.floor((n - 1) / 2), hi = Math.floor(n / 2);
  let seen = 0, a = NaN;
  for (const bpm of [...frames.keys()].sort((x, y) => x - y)) {
    seen += frames.get(bpm)!;
    if (Number.isNaN(a) && lo < seen) a = bpm;
    if (hi < seen) return (a + bpm) / 2;
  }
  return a;
}

/** What has been learned so far, or null when nothing has. */
export function songMapResult(s: SongMapState): SongMapResult | null {
  const bpm = s.lockedS >= MIN_LOCKED_S ? medianBpm(s.bpmFrames) : null;
  if (bpm === null && s.sections.length === 0) return null;
  let beatPhaseMs: number | null = null;
  if (bpm !== null) {
    const beatLenMs = MS_PER_MINUTE / bpm;
    const ph = Math.atan2(s.phaseY, s.phaseX) / (2 * Math.PI) * beatLenMs;
    beatPhaseMs = ((ph % beatLenMs) + beatLenMs) % beatLenMs;
  }
  const sections = s.sections.map((x) => ({ tMs: x.tMs, id: x.id })).sort((a, b) => a.tMs - b.tMs);
  // Stretches that touch or overlap are one: a pause resumes where it
  // stopped, and a seek back plays over what was heard before it.
  const heard = s.heard.map((h) => ({ fromMs: h.fromMs, toMs: h.toMs })).sort((a, b) => a.fromMs - b.fromMs);
  let n = 0;
  for (const h of heard) {
    if (n > 0 && h.fromMs <= heard[n - 1].toMs) heard[n - 1].toMs = Math.max(heard[n - 1].toMs, h.toMs);
    else heard[n++] = h;
  }
  heard.length = n;
  // Anything learned was learned on a frame heard, so there is at least one stretch.
  return { bpm, beatPhaseMs, sections, heard, fromMs: heard[0].fromMs, toMs: heard[n - 1].toMs };
}

/**
 * The doc with what a listen learned. Sections are replaced only inside the
 * stretches heard. One span from the first to the last would reach across
 * a forward seek: play 0-30 s, seek to 150 s, and every section saved
 * between 30 and 150 s would be erased by a listen that never heard them.
 */
export function mergeSongMap(doc: SongDoc, r: SongMapResult): SongDoc {
  const heard = (tMs: number): boolean => r.heard.some((h) => tMs >= h.fromMs && tMs <= h.toMs);
  const sections = doc.sections.filter((x) => !heard(x.tMs)).concat(r.sections).sort((a, b) => a.tMs - b.tMs);
  // Taken as a pair: a new bpm with an old phase is a grid that matches neither listen.
  const grid = r.bpm !== null && r.beatPhaseMs !== null;
  return { ...doc, bpm: grid ? r.bpm : doc.bpm, beatPhaseMs: grid ? r.beatPhaseMs : doc.beatPhaseMs, sections };
}

// ── The AI bake ─────────
/** What the bake needs from director.ts, mixer.ts and perform.ts, which this module cannot import. */
export interface BakeAi {
  sectionCues: SectionCuesFn;
  cueToLook: (c: Cue, hit: boolean) => CueLook;
  hitLanes: ReadonlySet<LaneId>;
  /** director.CO2_COOLDOWN_BEATS. */
  co2CooldownBeats: number;
  /** Each lane's name, for the blocks' names on the timeline. */
  laneNames: Record<LaneId, string>;
  /** perform.LANE_COLORS. */
  laneColors: Record<LaneId, string>;
}

/**
 * The AI director's show for the song, as a take of `by: 'ai'` events: each
 * section from its start to the next one's (the last to the end) cued as the
 * director cues it live, with the drops numbered and the CO2 cooldown kept.
 * Null without a grid or sections, which is all the bake has to go on.
 */
export function bakeAiTake(doc: SongDoc, ai: BakeAi, ids: { takeId: string; nowMs: number }): Take | null {
  const { bpm, beatPhaseMs, durationMs, sections } = doc;
  if (bpm === null || beatPhaseMs === null || sections.length === 0) return null;
  const clip = (tMs: number): number => Math.min(durationMs, Math.max(0, tMs));
  const msOf = (beat: number): number => clip(gridMs(beat, bpm, beatPhaseMs));
  const nDrops = sections.filter((x) => x.id === 'drop').length;
  const events: TakeEvent[] = [];
  let dropIndex = 0, lastCo2Beat: number | null = null, n = 0;
  sections.forEach((sec, k) => {
    const s = gridBeat(sec.tMs, bpm, beatPhaseMs);
    const e = gridBeat(k + 1 < sections.length ? sections[k + 1].tMs : durationMs, bpm, beatPhaseMs);
    const drop = sec.id === 'drop';
    for (const c of ai.sectionCues(sec.id, s, e, dropIndex, drop && dropIndex === nDrops - 1)) {
      // As stepDirector does: measured from the last CO2 cue let through, not the last one asked for.
      if (c.lane === 'co2') {
        if (lastCo2Beat !== null && c.s - lastCo2Beat < ai.co2CooldownBeats) continue;
        lastCo2Beat = c.s;
      }
      const hit = ai.hitLanes.has(c.lane);
      const look = ai.cueToLook(c, hit);
      // A screen's look is its content; every other lane's is its pattern.
      const what = look.content !== 'fixture' ? look.content : look.pat;
      const lane = ai.laneNames[c.lane];
      const cue: CueSnapshot = {
        padId: null, name: what === 'fixture' ? lane : `${lane}: ${what}`, color: ai.laneColors[c.lane],
        target: { kind: 'lane', lane: c.lane }, look,
      };
      const span = `ai-${ids.takeId}-${n++}`;
      const ev = (kind: TakeEvent['kind'], tMs: number): TakeEvent => ({ span, tMs, beat: gridBeat(tMs, bpm, beatPhaseMs), kind, by: 'ai', cue });
      // A hit lane firing once is one shot; one firing every bar or beat is a span the mixer fires through.
      if (hit && c.fire === 'once') {
        events.push(ev('shot', msOf(c.s)));
        continue;
      }
      const onMs = msOf(c.s), offMs = msOf(c.e);
      if (offMs > onMs) events.push(ev('on', onMs), ev('off', offMs));
    }
    if (drop) dropIndex++;
  });
  events.sort((a, b) => a.tMs - b.tMs);
  return { id: ids.takeId, name: AI_TAKE_NAME, source: 'ai', events, createdAt: ids.nowMs, durationMs };
}
