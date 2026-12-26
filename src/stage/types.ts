// The stage's data contract. Types only: model.ts and palette.ts import it
// with `import type`, which tsc erases, so they stay runnable under plain
// node in check:stage.

// ── Vocabulary ─────────
export type ItemKind =
  | 'deck' | 'booth' | 'barrier' | 'truss' | 'crowd' | 'riser' | 'catwalk' | 'tower'
  | 'speaker' | 'sub' | 'frontfill' | 'delaytower'
  | 'laser' | 'heads' | 'tubes' | 'strobe' | 'blinder' | 'screen'
  | 'co2' | 'flame' | 'spark'
  | 'mirrorball' | 'pixelbar' | 'par' | 'followspot' | 'confetti' | 'lowfog';

export type PaletteId = 'neon' | 'ice' | 'gold' | 'blue' | 'red' | 'white' | 'cyanpink' | 'acid';

export type ColorMode = 'solid' | 'two' | 'rainbow' | 'palette' | 'beat';
export type Driver = 'kick' | 'bass' | 'hats' | 'vocals' | 'level' | 'always';

export type ViewId = 'floor' | 'front' | 'back' | 'balcony' | 'booth' | 'side';

// ── Stage ─────────
export interface Room {
  w: number;
  d: number;
  h: number;
  /** Z of the back wall. Depth grows toward the audience from here. */
  z0: number;
}

export interface StageItem {
  id: string;
  kind: ItemKind;
  name: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  w?: number;
  d?: number;
  h?: number;
  count?: number;
  gap?: number;
  tilt?: number;
  spread?: number;
  beams?: number;
  speed?: number;
  density?: number;
  legs?: boolean;
  flip?: boolean;
  edge?: boolean;
  pattern?: string;
  colorMode?: ColorMode;
  color?: string;
  color2?: string;
  driver?: Driver;
  content?: string;
  text?: string;
  /** A name a pad can target to light several items together, like "Truss left". */
  group?: string;
  /**
   * A sound item's vertical aim, in degrees up from level; its horizontal aim
   * is `yaw`. Not `tilt`: on a line array that is the Curve, the splay
   * between its boxes, which the 3D view draws and the acoustic model ignores.
   */
  aim?: number;
  /** A sound item's coverage, in degrees: the full cone, edge to edge, where it is 6 dB down. */
  coverage?: number;
  levelDb?: number;
  delayMs?: number;
  /** A sub's polarity flipped. */
  invert?: boolean;
}

export interface Stage {
  v: 1;
  id: string;
  name: string;
  room: Room;
  pal: PaletteId;
  haze: number;
  items: StageItem[];
}

/** Haze lives on the Stage, not here: the slider edits the stage it belongs to. */
export interface StageStore {
  v: 1;
  currentId: string;
  user: Stage[];
  view: ViewId;
}

// ── Sound ─────────
/**
 * One point the acoustic model hears from, resolved by `fixtures.soundSources`:
 * a speaker, front fill or delay tower is one source, and each unit of a sub
 * row is its own, at the position its row slot puts it. `id` is the item's id
 * and `unit` the sub unit's index (0 for everything else). `boxes` is a line
 * array's box count (1 for everything else). Every field is filled, so the
 * model never guesses at a default.
 */
export interface SoundSource {
  id: string;
  unit: number;
  name: string;
  kind: 'speaker' | 'sub' | 'frontfill' | 'delaytower';
  x: number;
  y: number;
  z: number;
  yawDeg: number;
  aimDeg: number;
  coverageDeg: number;
  levelDb: number;
  delayMs: number;
  invert: boolean;
  boxes: number;
}

// ── Builder fields ─────────
/** `hint` is the field's visible one-line description, for a field whose label alone would mislead. */
export type FieldSpec = { key: string; label: string; hint?: string } & (
  | { type: 'range'; min: number; max: number; step: number; unit: string }
  | { type: 'select'; options: [string, string][] }
  | { type: 'check' }
  | { type: 'color' }
  | { type: 'text' }
);

// ── Live audio ─────────
/** One frame of what the music is doing, each from 0 to 1. */
export interface Features {
  kick: number;
  bass: number;
  hats: number;
  vocals: number;
  level: number;
}

// ── Lanes and cues ─────────
export type LaneId =
  | 'screens' | 'lasers' | 'beams' | 'tubes' | 'strobes' | 'co2' | 'flame' | 'spark'
  | 'mirrorball' | 'pixels' | 'wash' | 'follow' | 'confetti' | 'fog';
export type SectionId = 'intro' | 'groove' | 'build' | 'drop' | 'break';

/** A rule that lights one lane for a span of beats. `e` may be Infinity: a live section has no known end. */
export interface Cue {
  id: string;
  lane: LaneId;
  s: number;
  e: number;
  lvl: number;
  pat: string;
  pal: 'song' | 'songAlt' | 'fixture' | PaletteId;
  content: string;
  rate: 'hit' | 'beat' | '8th' | '16th' | 'ramp';
  fire: 'once' | 'bar' | 'beat';
  /** A human look's movement multiplier; absent means 1 (each fixture's own). */
  speed?: number;
}

/** What one lane is doing right now, after the cues are resolved. */
export interface LaneLook {
  on: boolean;
  lvl: number;
  pat: string;
  pal: Cue['pal'] | null;
  content: string;
  /** Seconds since the lane's cue began. */
  age: number;
  /** Seconds since each shot fired in the last 2.2 s (hit lanes only). */
  fires: number[];
  /** Seconds since the last strobe flash began (9 when the lane is not flashing). */
  flashAge: number;
  /** Multiplies the movement of every fixture on the lane; 1 means each fixture's own. */
  speed: number;
}
export type Lanes = Record<LaneId, LaneLook>;

// ── Performing ─────────
/** Who runs a lane: the AI director, the person, or both with the person winning while they hold a pad. */
export type LaneMode = 'ai' | 'mix' | 'you';
export type LaneModes = Record<LaneId, LaneMode>;

/**
 * What a pad lights. Every target names its lane, because a pad's look is read
 * per lane and the timeline has one row per lane; `group` and `item` narrow it
 * to that lane's fixtures.
 */
export type CueTarget =
  | { kind: 'lane'; lane: LaneId }
  | { kind: 'group'; lane: LaneId; group: string }
  | { kind: 'item'; lane: LaneId; itemId: string };

/**
 * A human look. `pat` is read per lane: the pattern for lasers, heads and
 * tubes; the flash rate ('hit' | 'beat' | '8th' | '16th') for strobes; the
 * fire mode ('once' | 'bar' | 'beat') for hit lanes. `content` is for screens.
 */
export interface CueLook {
  pat: string;
  pal: Cue['pal'];
  lvl: number;
  content: string;
  speed: number;
}

/**
 * A human cue that is on now. `itemIds` is null for the whole lane and is
 * resolved when the cue starts (a group's members at that moment). `endBeat`
 * is Infinity while held or toggled on, and always startBeat + SHOT_BEATS for
 * a shot. `key` is the span that started it: at most one cue per key is live,
 * so a re-press replaces its cue instead of stacking a second.
 */
export interface ActiveCue {
  key: string;
  source: 'live' | 'take';
  padId: string | null;
  lane: LaneId;
  itemIds: readonly string[] | null;
  look: CueLook;
  shot: boolean;
  startBeat: number;
  endBeat: number;
}

// ── Pads ─────────
export type PadTrigger = 'tap' | 'hold' | 'toggle' | 'shot';
export type Quantize = 'off' | 'beat' | 'bar';

/** `key` is a KeyboardEvent.code, so Shift and Caps Lock never change what a key fires. */
export interface PadCue {
  id: string;
  name: string;
  color: string;
  key: string | null;
  target: CueTarget;
  look: CueLook;
  trigger: PadTrigger;
  lengthBeats: number;
  quantize: Quantize;
}

export interface PadBank {
  name: string;
  pads: PadCue[];
}

export interface PerformStore {
  v: 1;
  banks: PadBank[];
  bank: number;
  modes: LaneModes;
  learn: boolean;
}

/** A take copies its cue (D14): editing a pad later never rewrites a recording. */
export interface CueSnapshot {
  padId: string | null;
  name: string;
  color: string;
  target: CueTarget;
  look: CueLook;
}

/** `on` and its `off` share `span`. */
export interface PadEdge {
  kind: 'on' | 'off' | 'shot';
  span: string;
  beat: number;
  cue: CueSnapshot;
}

// ── Takes and songs ─────────
/**
 * One recorded edge, against the song's own clock. Replay is by `tMs`;
 * `beat` is the song's beat there (`songs.trackBeat`), shown and snapped to.
 * An `on` and its `off` share `span`; a shot is one event.
 */
export interface TakeEvent {
  span: string;
  tMs: number;
  beat: number;
  kind: 'on' | 'off' | 'shot';
  by: 'human' | 'ai';
  cue: CueSnapshot;
}

export interface Take {
  id: string;
  name: string;
  source: 'human' | 'ai' | 'mix';
  events: TakeEvent[];
  createdAt: number;
  /**
   * The track length this take was recorded against. Absent on takes saved
   * before it existed, which go by their song's `durationMs`. Without it, a
   * take recorded on a new version of a song was matched against the old
   * one and never played (`songs.takeMatches`).
   */
  durationMs?: number;
}

/** A song's beat grid: `songs.trackBeat(tMs, bpm, beatPhaseMs)` is its beat at `tMs`. */
export interface SongGrid {
  bpm: number;
  beatPhaseMs: number;
}

/** What the feed says about the playing track. */
export interface SongMeta {
  trackId: string;
  title: string;
  artist: string;
  durationMs: number;
}

/**
 * Everything kept for one track. `durationMs` is the length the takes were
 * recorded against, so a relinked id or a remaster of another length can be
 * refused (`songs.takeMatches`). `bpm` and `beatPhaseMs` are null until known;
 * `playedAt` decides which songs the cap drops. `activeTakeId` null is "no
 * take": the AI and the pads only.
 */
export interface SongDoc {
  v: 1;
  trackId: string;
  title: string;
  artist: string;
  durationMs: number;
  bpm: number | null;
  beatPhaseMs: number | null;
  sections: { tMs: number; id: SectionId }[];
  takes: Take[];
  activeTakeId: string | null;
  playedAt: number;
}

export interface SongsStore {
  v: 1;
  songs: Record<string, SongDoc>;
}

// ── Song map and the AI bake ─────────
/** director.sectionCues' shape, so songMap.ts can be handed it and stay import-free. */
export type SectionCuesFn = (type: SectionId, s: number, e: number, dropIndex: number, lastDrop: boolean) => Cue[];

/**
 * What one listen to a track taught (`songMap.songMapResult`). `bpm` and
 * `beatPhaseMs` are null until the clock has been locked long enough; the
 * sections are the boundaries heard, sorted, each inside one of `heard`.
 * `heard` is the stretches of the track actually played, sorted and apart:
 * only those may overwrite what was saved, so a stretch a seek skipped keeps
 * its saved sections. `fromMs` and `toMs` are their overall bounds.
 */
export interface SongMapResult {
  bpm: number | null;
  beatPhaseMs: number | null;
  sections: { tMs: number; id: SectionId }[];
  heard: { fromMs: number; toMs: number }[];
  fromMs: number;
  toMs: number;
}

export interface Toggles {
  freeze: boolean;
  blinder: boolean;
  blackout: boolean;
  safety: boolean;
  fullStrobe: boolean;
}

// ── Feed ─────────
/** What the main window sends the Stage over the MessagePort. */
export type FeedMessage =
  | { kind: 'audio'; t: number; features: Features; spectrum: number[]; bpm: number | null; bpmConfidence: number }
  | { kind: 'track'; id: string | null; title: string; artist: string; key: string | null; palette: string[] | null; isPlaying: boolean }
  /** `atMs` is `Date.now()` in the main window: both windows share the wall clock, but `performance.now()` origins differ. */
  | { kind: 'position'; trackId: string | null; positionMs: number; atMs: number; isPlaying: boolean; durationMs: number };

// ── Fixture frame ─────────
// What every fixture should be doing this frame, in the units hardware speaks
// (spec D10). The 3D preview draws only from this; a DMX or laser output added
// later is one more consumer of the same frame, so neither can drift from the
// show the other is showing.

/** Linear RGB, each from 0 to 1. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * One beam, in the fixture's own frame, in degrees. `pan` turns about the
 * fixture's vertical axis from straight ahead, toward the crowd (+z) before
 * the item's `yaw`; positive pans toward the item's own +x. `tilt` is up from
 * horizontal. `beamWorld` turns this into a ray in the room.
 */
export interface BeamState {
  pan: number;
  tilt: number;
  color: Rgb;
  dimmer: number;
}

/**
 * Units are in position order along the item (unit 0 at its own -x end, before
 * `yaw`), whatever `flip` says: flip changes which unit plays which part of a
 * pattern, not where the units hang, so a hardware patch maps unit i to one
 * physical head for good. Tubes and edge strips have no dimmer channel, so
 * their intensity is folded into the colour. A tube's pixel 0 is its bottom.
 * A screen's `edge` is null when it has no edge strip, and black when the
 * strip is there but dark, so the frame's shape follows the stage, not the show.
 * Its `blast` (0 to 1) is the Blinder's white wash over the picture.
 *
 * A mirror ball's `rotDeg` (0 to 360) is how far the ball has turned, and its
 * `spots` are its pin spots, aimed at the ball (`fixtures.mirrorSpotWorld`
 * says where each hangs). A pixel bar's 24 `pixels` are unit 0 at its -x end,
 * intensity folded into the colour as on a tube. A PAR row is one colour and
 * one dimmer for every can. A followspot's `iris` is its beam angle in
 * degrees. Low fog's `output` (0 to 1) is how hard the machine runs; it is not
 * a light, so Blackout leaves it running.
 */
export type FixtureState =
  | { kind: 'laser'; id: string; beams: BeamState[] }
  | { kind: 'heads'; id: string; heads: (BeamState & { zoom: number })[] }
  | { kind: 'tubes'; id: string; tubes: Rgb[][] }
  | { kind: 'strobe' | 'blinder'; id: string; units: { dimmer: number; color: Rgb }[] }
  /** `firing` is a request, never a command: hardware must add arming and interlocks first. */
  | { kind: 'co2' | 'flame' | 'spark'; id: string; units: { firing: boolean; ageS: number | null }[] }
  | { kind: 'screen'; id: string; content: string; dimmer: number; blast: number; palette: [Rgb, Rgb, Rgb]; edge: Rgb | null }
  | { kind: 'mirrorball'; id: string; rotDeg: number; spots: BeamState[] }
  | { kind: 'pixelbar'; id: string; pixels: Rgb[] }
  | { kind: 'par'; id: string; color: Rgb; dimmer: number }
  | { kind: 'followspot'; id: string; beam: BeamState & { iris: number } }
  /** As CO2: `firing` is a request, never a command. */
  | { kind: 'confetti'; id: string; units: { firing: boolean; ageS: number | null }[] }
  | { kind: 'lowfog'; id: string; output: number };

export interface FixtureFrame {
  tS: number;
  /** The beat the movement was computed at: the live beat, or the one Freeze is holding. */
  beat: number;
  haze: number;
  /** In `stage.items` order, with the structure and sound items (deck, booth, barrier, truss, crowd, riser, catwalk, tower, speaker, sub, frontfill, delaytower) left out. */
  fixtures: FixtureState[];
}

/**
 * The seam a hardware output implements: it is handed every frame the preview draws.
 *
 * - The frame and everything in it is ONE object, reused and refilled in place
 *   every frame, so the live loop allocates nothing. Copy what you keep; a
 *   reference held past `send` changes under you.
 * - `send` runs after `scene.render`, inside the Stage window's rAF, so it
 *   runs only while that window is visible: hidden or minimised, no frames
 *   arrive. Fine for a preview; before any hardware (Phase 5) the show clock
 *   has to move off rAF, or minimising the window freezes the rig.
 */
export interface ShowOutput {
  send(frame: FixtureFrame, stage: Stage): void;
  dispose(): void;
}
