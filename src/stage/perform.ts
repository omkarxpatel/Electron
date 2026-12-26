// Pads, banks, triggers and keys. Pure and import-free (`import type` only):
// check:stage compiles it standalone under plain node, where an extensionless
// relative import cannot resolve and the module would silently drop out of the
// only coverage it has.
import type {
  ActiveCue, CueLook, CueSnapshot, CueTarget, LaneId, LaneMode, LaneModes,
  PadBank, PadCue, PadEdge, PadTrigger, PerformStore, Quantize,
} from './types';

// ── Constants ─────────
export const PERFORM_KEY = 'av.stage.perform.v1';
export const BANK_COUNT = 4;
export const PADS_PER_BANK = 16;
export const QUANTIZE_GRACE_BEATS = 0.125;
export const MIN_HOLD_BEATS = 0.5;
export const LENGTH_BEATS_RANGE: readonly [number, number] = [0.25, 64];
export const PAD_NAME_MAX_CHARS = 40;
/** Pruned cues stay this long past their hand back, so the mixer's fire window can still read a shot. */
const PRUNE_AFTER_HANDBACK_BEATS = 8;
/** Mirrors mixer.SHOT_BEATS and handbackBeat; a check case pins both copies. */
const SHOT_BEATS = 1;
const HANDBACK_SLACK_BEATS = 1e-9;
const KEY_MAX_CHARS = 24;

/** Keys the stage or the timeline already owns; a pad bound to one would fight it. */
export const RESERVED_CODES: readonly string[] = [
  'KeyB', 'KeyX', 'KeyF', 'KeyT', 'KeyR', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'Space', 'Enter', 'Tab', 'Delete', 'Backspace',
];

export const LANE_COLORS: Record<LaneId, string> = {
  screens: '#67d4e4', lasers: '#7dff5a', beams: '#b9c3ff', tubes: '#ff7ad9',
  strobes: '#f4f6fb', co2: '#9fdcff', flame: '#ff8a2a', spark: '#ffd45e',
  mirrorball: '#d9d2ff', pixels: '#5affc8', wash: '#ffb86b', follow: '#fff3c4', confetti: '#ff6fa8', fog: '#8fa3b8',
};

/** The only lanes that offer Shot: a hit lane fires once, strobes and sparks get a one-beat cue. */
export const SHOT_LANES: LaneId[] = ['strobes', 'co2', 'flame', 'spark', 'confetti'];

const TRIGGERS: readonly PadTrigger[] = ['tap', 'hold', 'toggle', 'shot'];
const QUANTIZES: readonly Quantize[] = ['off', 'beat', 'bar'];
const MODES: readonly LaneMode[] = ['ai', 'mix', 'you'];
const PALETTES: readonly string[] = ['song', 'songAlt', 'fixture', 'neon', 'ice', 'gold', 'blue', 'red', 'white', 'cyanpink', 'acid'];
const BANK_NAMES = ['Bank A', 'Bank B', 'Bank C', 'Bank D'];

// ── Built-in pads ─────────
const pad = (
  n: number, key: string, name: string, lane: LaneId, trigger: PadTrigger,
  look: Partial<CueLook>, lengthBeats: number, quantize: Quantize,
): PadCue => ({
  id: `pad-${n}`,
  name,
  color: LANE_COLORS[lane],
  key,
  target: { kind: 'lane', lane },
  look: { pat: 'fixture', pal: 'song', lvl: 1, content: 'fixture', speed: 1, ...look },
  trigger,
  lengthBeats,
  quantize,
});

// Length is read only by tap pads; the others carry 8 so the field is always in range.
// Slots 3, 6, 8, 11, 12 and 16 went to the six lanes added after the mockup, so
// the bank still has a pad on every lane; each kept its slot's key. A store
// saved before keeps its own pads: only a fresh bank A starts from these.
export const BUILT_IN_PADS: readonly PadCue[] = [
  pad(1, 'Digit1', 'Laser fan', 'lasers', 'tap', { pat: 'fan' }, 8, 'beat'),
  pad(2, 'Digit2', 'Laser tunnel', 'lasers', 'hold', { pat: 'tunnel' }, 8, 'off'),
  pad(3, 'Digit3', 'Mirror ball', 'mirrorball', 'toggle', {}, 8, 'bar'),
  pad(4, 'Digit4', 'Screens: tunnel', 'screens', 'toggle', { content: 'tunnel' }, 8, 'bar'),
  pad(5, 'KeyQ', 'Heads ballyhoo', 'beams', 'hold', { pat: 'ballyhoo' }, 8, 'off'),
  pad(6, 'KeyW', 'Pixel bars chase', 'pixels', 'tap', { pat: 'chase' }, 8, 'beat'),
  pad(7, 'KeyE', 'Tubes chase', 'tubes', 'tap', { pat: 'chase' }, 8, 'beat'),
  pad(8, 'KeyY', 'PAR wash', 'wash', 'hold', {}, 8, 'off'),
  pad(9, 'KeyA', 'Strobe hit', 'strobes', 'shot', { pat: 'hit' }, 8, 'off'),
  pad(10, 'KeyS', 'Strobe 8ths', 'strobes', 'hold', { pat: '8th' }, 8, 'off'),
  pad(11, 'KeyD', 'Low fog', 'fog', 'hold', {}, 8, 'off'),
  pad(12, 'KeyG', 'Followspot on the DJ', 'follow', 'toggle', {}, 8, 'bar'),
  pad(13, 'KeyZ', 'CO2 blast', 'co2', 'shot', { pat: 'once' }, 8, 'beat'),
  pad(14, 'KeyC', 'Flames every beat', 'flame', 'tap', { pat: 'beat' }, 4, 'bar'),
  pad(15, 'KeyV', 'Cold sparks', 'spark', 'hold', {}, 8, 'off'),
  pad(16, 'KeyN', 'Confetti', 'confetti', 'shot', { pat: 'once' }, 8, 'beat'),
];

const clonePad = (p: PadCue): PadCue => ({ ...p, target: { ...p.target }, look: { ...p.look } });

export function defaultPerform(laneIds: readonly LaneId[]): PerformStore {
  const modes = {} as LaneModes;
  for (const id of laneIds) modes[id] = 'mix';
  return {
    v: 1,
    banks: BANK_NAMES.map((name, i) => ({ name, pads: i === 0 ? BUILT_IN_PADS.map(clonePad) : [] })),
    bank: 0,
    modes,
    learn: true,
  };
}

// ── Sanitize ─────────
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

function sanitizeTarget(v: unknown, laneIds: readonly LaneId[]): CueTarget | null {
  if (!isObj(v) || typeof v.lane !== 'string' || !laneIds.includes(v.lane as LaneId)) return null;
  const lane = v.lane as LaneId;
  if (v.kind === 'lane') return { kind: 'lane', lane };
  if (v.kind === 'group' && typeof v.group === 'string' && v.group) return { kind: 'group', lane, group: v.group };
  if (v.kind === 'item' && typeof v.itemId === 'string' && v.itemId) return { kind: 'item', lane, itemId: v.itemId };
  return null;
}

function sanitizePad(v: unknown, laneIds: readonly LaneId[], fallbackId: string): PadCue | null {
  if (!isObj(v)) return null;
  const target = sanitizeTarget(v.target, laneIds);
  if (!target) return null;
  const lane = target.lane;
  const l = isObj(v.look) ? v.look : {};
  const look: CueLook = {
    pat: typeof l.pat === 'string' ? l.pat.slice(0, 24) : 'fixture',
    pal: (typeof l.pal === 'string' && PALETTES.includes(l.pal) ? l.pal : 'song') as CueLook['pal'],
    lvl: typeof l.lvl === 'number' && Number.isFinite(l.lvl) ? clamp(l.lvl, 0, 1) : 1,
    content: typeof l.content === 'string' ? l.content.slice(0, 24) : 'fixture',
    speed: typeof l.speed === 'number' && Number.isFinite(l.speed) ? clamp(l.speed, 0.25, 4) : 1,
  };
  let trigger: PadTrigger = TRIGGERS.includes(v.trigger as PadTrigger) ? (v.trigger as PadTrigger) : 'tap';
  // A shot on a lane with no shot gesture would be a cue that never ends sensibly.
  if (trigger === 'shot' && !SHOT_LANES.includes(lane)) trigger = 'tap';
  const key = typeof v.key === 'string' && /^[A-Za-z0-9]{1,24}$/.test(v.key) && v.key.length <= KEY_MAX_CHARS && !isReservedKey(v.key)
    ? v.key : null;
  return {
    id: typeof v.id === 'string' && v.id ? v.id.slice(0, 64) : fallbackId,
    name: typeof v.name === 'string' ? v.name.slice(0, PAD_NAME_MAX_CHARS) : 'Pad',
    // The colour reaches a style attribute; only a plain hex ever does.
    color: typeof v.color === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.color) ? v.color : LANE_COLORS[lane],
    key,
    target,
    look,
    trigger,
    lengthBeats: typeof v.lengthBeats === 'number' && Number.isFinite(v.lengthBeats)
      ? clamp(v.lengthBeats, LENGTH_BEATS_RANGE[0], LENGTH_BEATS_RANGE[1]) : 8,
    quantize: QUANTIZES.includes(v.quantize as Quantize) ? (v.quantize as Quantize) : 'off',
  };
}

export function sanitizePerform(v: unknown, laneIds: readonly LaneId[]): { store: PerformStore; notice: string | null } {
  if (v === undefined || v === null) return { store: defaultPerform(laneIds), notice: null };
  if (!isObj(v) || v.v !== 1 || !Array.isArray(v.banks)) {
    return { store: defaultPerform(laneIds), notice: "Your pads couldn't be read, so the built-in pads are back." };
  }
  let dropped = 0;
  const banks: PadBank[] = [];
  for (let b = 0; b < Math.min(v.banks.length, BANK_COUNT); b++) {
    const raw = v.banks[b];
    const rawPads = isObj(raw) && Array.isArray(raw.pads) ? raw.pads : [];
    if (rawPads.length > PADS_PER_BANK) dropped += rawPads.length - PADS_PER_BANK;
    const pads: PadCue[] = [];
    const ids = new Set<string>();
    rawPads.slice(0, PADS_PER_BANK).forEach((rp, i) => {
      const p = sanitizePad(rp, laneIds, `pad-${b}-${i}`);
      if (!p) { dropped++; return; }
      // Duplicate ids would make one pad's hold release the other's.
      if (ids.has(p.id)) p.id = `pad-${b}-${i}`;
      ids.add(p.id);
      pads.push(p);
    });
    const name = isObj(raw) && typeof raw.name === 'string' && raw.name ? raw.name.slice(0, PAD_NAME_MAX_CHARS) : BANK_NAMES[b];
    banks.push({ name, pads });
  }
  if (v.banks.length > BANK_COUNT) dropped += v.banks.length - BANK_COUNT;
  while (banks.length < BANK_COUNT) banks.push({ name: BANK_NAMES[banks.length], pads: [] });

  const rawModes = isObj(v.modes) ? v.modes : {};
  const modes = {} as LaneModes;
  for (const id of laneIds) modes[id] = MODES.includes(rawModes[id] as LaneMode) ? (rawModes[id] as LaneMode) : 'mix';

  const bank = typeof v.bank === 'number' && Number.isInteger(v.bank) && v.bank >= 0 && v.bank < BANK_COUNT ? v.bank : 0;
  return {
    store: { v: 1, banks, bank, modes, learn: typeof v.learn === 'boolean' ? v.learn : true },
    notice: dropped > 0 ? `Dropped ${dropped} saved pad${dropped === 1 ? '' : 's'} that could not be used.` : null,
  };
}

// ── Quantize ─────────
export function quantizeStart(beat: number, q: Quantize): number {
  if (q === 'off') return beat;
  const g = q === 'bar' ? 4 : 1;
  const b0 = Math.floor(beat / g) * g;
  // A press a hair late still lands on the beat it meant.
  return beat - b0 <= QUANTIZE_GRACE_BEATS ? b0 : b0 + g;
}

// ── Keys ─────────
export function keyLabel(code: string): string {
  const m = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code);
  if (!m) return code;
  return m[1] ?? m[2] ?? `Num ${m[3]}`;
}

export const isReservedKey = (code: string): boolean => RESERVED_CODES.includes(code);

/** Only the current bank's keys fire, so another bank's pad is never a conflict. */
export const keyConflicts = (bank: PadBank, code: string, exceptPadId: string): PadCue[] =>
  bank.pads.filter((p) => p.key === code && p.id !== exceptPadId);

const NON_TEXT_INPUTS = ['button', 'submit', 'reset', 'image'];

/** Stricter than a text-entry test on purpose: a focused slider owns the arrow keys and letters too. */
export function blocksPadKeys(el: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return tag === 'INPUT' && !NON_TEXT_INPUTS.includes((el.type ?? 'text').toLowerCase());
}

// ── Live timing ─────────
interface OpenSpan {
  span: string;
  trigger: PadTrigger;
  cue: ActiveCue;
  snap: CueSnapshot;
}

export interface LiveState {
  cues: ActiveCue[];
  /** The span a pad currently has running, by pad id. */
  open: Map<string, OpenSpan>;
  counter: number;
}

export const createLive = (): LiveState => ({ cues: [], open: new Map(), counter: 0 });

export const liveCues = (s: LiveState): readonly ActiveCue[] => s.cues;

const handback = (endBeat: number): number => Math.ceil(endBeat - HANDBACK_SLACK_BEATS);

const snapshot = (pad: PadCue): CueSnapshot => ({
  padId: pad.id, name: pad.name, color: pad.color, target: { ...pad.target }, look: { ...pad.look },
});

function begin(
  s: LiveState, pad: PadCue, start: number, endBeat: number, shot: boolean, itemIds: readonly string[] | null,
): OpenSpan {
  const span = `span-${++s.counter}`;
  const cue: ActiveCue = {
    key: span, source: 'live', padId: pad.id, lane: pad.target.lane,
    itemIds: itemIds ? [...itemIds] : null, look: { ...pad.look }, shot, startBeat: start, endBeat,
  };
  s.cues.push(cue);
  const open = { span, trigger: pad.trigger, cue, snap: snapshot(pad) };
  s.open.set(pad.id, open);
  return open;
}

const off = (o: OpenSpan, beat: number): PadEdge => {
  o.cue.endBeat = beat;
  return { kind: 'off', span: o.span, beat, cue: o.snap };
};

const on = (o: OpenSpan): PadEdge => ({ kind: 'on', span: o.span, beat: o.cue.startBeat, cue: o.snap });

export function padDown(
  s: LiveState, pad: PadCue, beat: number, itemIds: readonly string[] | null, repeat: boolean,
): PadEdge[] {
  // One press is one gesture; macOS keydown auto-repeat must not re-fire it.
  if (repeat) return [];
  const start = quantizeStart(beat, pad.quantize);
  const prev = s.open.get(pad.id);
  const edges: PadEdge[] = [];

  if (pad.trigger === 'toggle' && prev && prev.trigger === 'toggle' && prev.cue.endBeat === Infinity) {
    s.open.delete(pad.id);
    return [off(prev, start)];
  }
  // A running tap, or a hold whose up never arrived, is ended at the new start: one live cue per span.
  if (prev && prev.cue.endBeat > start) edges.push(off(prev, start));

  if (pad.trigger === 'shot') {
    const o = begin(s, pad, start, start + SHOT_BEATS, true, itemIds);
    s.open.delete(pad.id);
    edges.push({ kind: 'shot', span: o.span, beat: start, cue: o.snap });
    return edges;
  }
  const end = pad.trigger === 'tap' ? start + pad.lengthBeats : Infinity;
  const o = begin(s, pad, start, end, false, itemIds);
  edges.push(on(o));
  if (pad.trigger === 'tap') edges.push({ kind: 'off', span: o.span, beat: end, cue: o.snap });
  return edges;
}

const holdEnd = (o: OpenSpan, beat: number) => Math.max(beat, o.cue.startBeat + MIN_HOLD_BEATS);

export function padUp(s: LiveState, pad: PadCue, beat: number): PadEdge[] {
  const o = s.open.get(pad.id);
  if (!o || o.trigger !== 'hold' || o.cue.endBeat !== Infinity) return [];
  s.open.delete(pad.id);
  return [off(o, holdEnd(o, beat))];
}

export function releaseAll(s: LiveState, beat: number): PadEdge[] {
  const edges: PadEdge[] = [];
  for (const [padId, o] of [...s.open]) {
    if (o.trigger === 'hold' && o.cue.endBeat === Infinity) {
      s.open.delete(padId);
      edges.push(off(o, holdEnd(o, beat)));
    }
  }
  return edges;
}

export function pruneLive(s: LiveState, beat: number): void {
  s.cues = s.cues.filter((c) => c.endBeat === Infinity || beat < handback(c.endBeat) + PRUNE_AFTER_HANDBACK_BEATS);
  for (const [padId, o] of [...s.open]) if (!s.cues.includes(o.cue)) s.open.delete(padId);
}
