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
