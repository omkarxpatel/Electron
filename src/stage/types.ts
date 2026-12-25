// The stage's data contract. Types only: model.ts and palette.ts import it
// with `import type`, which tsc erases, so they stay runnable under plain
// node in check:stage.

// ── Vocabulary ─────────
export type ItemKind =
  | 'deck' | 'booth' | 'barrier' | 'truss' | 'crowd'
  | 'speaker' | 'sub'
  | 'laser' | 'heads' | 'tubes' | 'strobe' | 'blinder' | 'screen'
  | 'co2' | 'flame' | 'spark';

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

// ── Builder fields ─────────
export type FieldSpec = { key: string; label: string } & (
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
export type LaneId = 'screens' | 'lasers' | 'beams' | 'tubes' | 'strobes' | 'co2' | 'flame' | 'spark';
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
}
export type Lanes = Record<LaneId, LaneLook>;

export interface Toggles {
  freeze: boolean;
  blinder: boolean;
  blackout: boolean;
  safety: boolean;
  haze: number;
  fullStrobe: boolean;
}

// ── Feed ─────────
/** What the main window sends the Stage over the MessagePort. */
export type FeedMessage =
  | { kind: 'audio'; t: number; features: Features; spectrum: number[]; bpm: number | null; bpmConfidence: number }
  | { kind: 'track'; id: string | null; title: string; artist: string; key: string | null; palette: string[] | null; isPlaying: boolean };
