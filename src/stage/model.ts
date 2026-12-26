import type { FieldSpec, ItemKind, PaletteId, Room, Stage, StageItem, StageStore, ViewId } from './types';

// ── Vocabulary ─────────
type Opts = [string, string][];
const PATTERNS: Opts = [['fan', 'Fan'], ['cone', 'Cone'], ['tunnel', 'Tunnel'], ['scan', 'Scan'], ['zigzag', 'Lattice'], ['sheet', 'Sheet'], ['chaos', 'Chaos']];
const HPATTERNS: Opts = [['sweep', 'Sweep'], ['fan', 'Fan'], ['ballyhoo', 'Ballyhoo'], ['still', 'Still']];
const TPATTERNS: Opts = [['chase', 'Chase'], ['pulse', 'Pulse'], ['still', 'Steady']];
const CMODES: Opts = [['solid', 'One color'], ['two', 'Two colors'], ['rainbow', 'Rainbow'], ['palette', 'Song palette'], ['beat', 'Changes each bar']];
const DRIVERS: Opts = [['kick', 'Kick'], ['bass', 'Bass'], ['hats', 'Hats'], ['vocals', 'Vocals'], ['level', 'Overall level'], ['always', 'Always on']];
const CONTENTS: Opts = [['spectrum', 'Spectrum'], ['wave', 'Waveform'], ['tunnel', 'Tunnel'], ['particles', 'Particles'], ['logo', 'Text'], ['title', 'Song title'], ['album', 'Album colors'], ['off', 'Off']];

const PALETTE_IDS: PaletteId[] = ['neon', 'ice', 'gold', 'blue', 'red', 'white', 'cyanpink', 'acid'];
const VIEW_IDS: ViewId[] = ['floor', 'front', 'back', 'balcony', 'booth', 'side'];

// ── Item defaults ─────────
type Defaults = Omit<StageItem, 'id' | 'kind'>;

// Mockup DEF, L443. The mockup leaves y and yaw off kinds that sit on the floor
// or face nobody (deck, crowd, barrier, subs). Here every kind carries both,
// as 0, so StageItem's numbers are true and nothing downstream has to guess.
export const DEF: Record<ItemKind, Defaults> = {
  deck: { name: 'Stage deck', x: 0, y: 0, z: -18.75, yaw: 0, w: 26, d: 9.5, h: 1.4 },
  booth: { name: 'DJ booth', x: 0, y: 1.4, z: -16.6, yaw: 0, w: 3.4, d: 1.1, h: 1.05 },
  barrier: { name: 'Barrier', x: 0, y: 0, z: -12.6, yaw: 0, w: 30 },
  truss: { name: 'Truss', x: 0, y: 11, z: -15, yaw: 0, w: 30, legs: true },
  crowd: { name: 'Crowd', x: 0, y: 0, z: 7, yaw: 0, w: 31, d: 38, density: 0.5 },
  speaker: { name: 'Line array', x: -14, y: 9, z: -14, yaw: 0, count: 8, tilt: 8, aim: -5, coverage: 90, levelDb: 0, delayMs: 0 },
  sub: { name: 'Subs', x: 0, y: 0, z: -13.6, yaw: 0, count: 6, gap: 1.3, levelDb: 0, delayMs: 0, invert: false },
  laser: { name: 'Laser', x: 0, y: 10.4, z: -15, yaw: 0, tilt: -10, beams: 16, spread: 50, pattern: 'fan', speed: 1, colorMode: 'solid', color: '#39ff7a', color2: '#ff3df0', driver: 'kick', flip: false },
  heads: { name: 'Moving heads', x: 0, y: 10.6, z: -10, yaw: 0, count: 6, gap: 3.5, spread: 8, tilt: -55, pattern: 'sweep', speed: 1, colorMode: 'solid', color: '#ffffff', color2: '#7a6bff', driver: 'bass', flip: false },
  tubes: { name: 'Light tubes', x: -10, y: 1.4, z: -15, yaw: 0, count: 6, gap: 0.9, h: 6.5, pattern: 'chase', colorMode: 'palette', color: '#ffffff', color2: '#ff3df0', driver: 'kick', flip: false },
  strobe: { name: 'Strobes', x: 0, y: 10.7, z: -12.5, yaw: 0, count: 6, gap: 3 },
  blinder: { name: 'Blinders', x: 0, y: 1.6, z: -14.6, yaw: 0, count: 4, gap: 4, color: '#ffb357' },
  screen: { name: 'Screen', x: 0, y: 6, z: -21.6, yaw: 0, w: 8, h: 4.5, content: 'spectrum', text: 'AFTER DARK', edge: true, driver: 'level' },
  co2: { name: 'CO2 jets', x: 0, y: 1.4, z: -14.4, yaw: 0, count: 4, gap: 5, h: 7 },
  flame: { name: 'Flames', x: 0, y: 1.4, z: -14.4, yaw: 0, count: 6, gap: 3.5, h: 5 },
  spark: { name: 'Cold sparks', x: 0, y: 1.4, z: -14.4, yaw: 0, count: 6, gap: 3, h: 3.5 },
  // Not in the mockup: added with the venue builder. `count` on a mirror ball
  // is its pin spots; `w` on a pixel bar is its length.
  mirrorball: { name: 'Mirror ball', x: 0, y: 9, z: -2, yaw: 0, w: 0.8, count: 2, speed: 1, color: '#ffffff' },
  pixelbar: { name: 'Pixel bar', x: 0, y: 1.5, z: -14, yaw: 0, w: 4, pattern: 'chase', speed: 1, colorMode: 'palette', color: '#ffffff', color2: '#ff3df0', driver: 'kick', flip: false },
  par: { name: 'PAR wash', x: 0, y: 10.5, z: -11, yaw: 0, count: 8, gap: 2, tilt: -60, spread: 25, colorMode: 'palette', color: '#ff8a2a', color2: '#7a6bff', driver: 'level' },
  followspot: { name: 'Followspot', x: 0, y: 12, z: 20, yaw: 180, spread: 6, color: '#fff4e0' },
  confetti: { name: 'Confetti', x: 0, y: 1.4, z: -14.4, yaw: 0, count: 2, gap: 8, h: 10 },
  lowfog: { name: 'Low fog', x: 0, y: 1.4, z: -14, yaw: 0, w: 20, d: 8, density: 0.6 },
  // Structure added with the builder's item list. Each stands on the floor, so
  // `h` is how tall it is and `y` stays 0 (the builder offers no height for them).
  riser: { name: 'Riser', x: 0, y: 0, z: -12, yaw: 0, w: 6, d: 3, h: 0.6 },
  catwalk: { name: 'Catwalk', x: 0, y: 0, z: -4, yaw: 0, w: 2, d: 14, h: 1.2 },
  tower: { name: 'Tower', x: 10, y: 0, z: 10, yaw: 0, w: 2, d: 2, h: 8 },
  // Sound added with the acoustic model. A front fill sits on the deck lip for
  // the first rows the hang flies over; a delay tower stands out in the crowd.
  frontfill: { name: 'Front fill', x: 0, y: 1.2, z: -13.6, yaw: 0, aim: -10, coverage: 90, levelDb: -6, delayMs: 0 },
  delaytower: { name: 'Delay tower', x: -10, y: 9, z: 12, yaw: 0, aim: -5, coverage: 70, levelDb: -3, delayMs: 0 },
};

// ── Editable fields ─────────
const RG = (key: string, label: string, min: number, max: number, step: number, unit: string): FieldSpec =>
  ({ key, label, type: 'range', min, max, step, unit });
const SEL = (key: string, label: string, options: Opts): FieldSpec => ({ key, label, type: 'select', options });
// What the acoustic model reads off a speaker, front fill or delay tower. Aim
// is the whole box's vertical aim; a line array's own splay is its Curve.
// Each says what it does to what you hear: Delay and Flip polarity read as
// studio jargon on their own, and they are the two that fix what a note asks.
const LEVEL: FieldSpec = { ...RG('levelDb', 'Level', -20, 6, 0.5, ' dB'), hint: 'Turns it up or down against the rest of the speakers.' };
const DELAY: FieldSpec = { ...RG('delayMs', 'Delay', 0, 300, 0.1, ' ms'), hint: 'Holds its sound back, so it arrives in step with speakers farther away.' };
const AIMED: FieldSpec[] = [
  { ...RG('aim', 'Aim up or down', -30, 15, 1, '°'), hint: 'Tips the whole box up or down, toward the ears it should reach.' },
  { ...RG('coverage', 'Coverage', 30, 120, 5, '°'), hint: 'How wide it spreads, edge to edge, before it is 6 dB quieter.' },
  LEVEL,
  DELAY,
];
const COLF: FieldSpec[] = [
  SEL('colorMode', 'Own colors', CMODES),
  { key: 'color', label: 'First color', type: 'color' },
  { key: 'color2', label: 'Second color', type: 'color' },
  SEL('driver', 'Follows', DRIVERS),
];

// Mockup FIELDS, L463.
export const FIELDS: Record<ItemKind, FieldSpec[]> = {
  deck: [RG('w', 'Width', 4, 44, 0.5, ' m'), RG('d', 'Depth', 2, 16, 0.5, ' m'), RG('h', 'Height', 0.2, 3, 0.1, ' m')],
  booth: [RG('w', 'Width', 1.5, 6, 0.1, ' m'), RG('d', 'Depth', 0.6, 2.5, 0.1, ' m'), RG('h', 'Height', 0.8, 1.4, 0.05, ' m')],
  barrier: [RG('w', 'Length', 2, 60, 0.5, ' m')],
  truss: [RG('w', 'Length', 2, 60, 0.5, ' m'), { key: 'legs', label: 'Legs to the floor', type: 'check' }],
  crowd: [RG('w', 'Width', 4, 70, 1, ' m'), RG('d', 'Depth', 4, 70, 1, ' m'), RG('density', 'People per m²', 0.1, 1.2, 0.05, '')],
  // Curve says it is looks only: the acoustic model ignores it, beside an Aim that matters.
  speaker: [
    { ...RG('count', 'Boxes', 1, 16, 1, ''), hint: 'More boxes play louder: twice as many is 3 dB more.' },
    { ...RG('tilt', 'Curve', 0, 20, 1, '°'), hint: 'Bends the hang for the look only. What you hear follows Aim up or down.' },
    ...AIMED,
  ],
  sub: [
    { ...RG('count', 'Subs', 1, 16, 1, ''), hint: 'How many subs stand in the row. They add up where they arrive together.' },
    { ...RG('gap', 'Gap', 0.8, 3, 0.1, ' m'), hint: 'The space between subs. A wider row makes the bass stronger in some places and weaker in others.' },
    LEVEL,
    DELAY,
    { key: 'invert', label: 'Flip polarity', type: 'check', hint: 'Makes these subs pull while the others push, so where they arrive together the bass cancels.' },
  ],
  laser: [SEL('pattern', 'Own pattern', PATTERNS), RG('beams', 'Beams', 1, 48, 1, ''), RG('spread', 'Spread', 2, 60, 1, '°'), RG('tilt', 'Tilt', -80, 80, 1, '°'), RG('speed', 'Speed', 0.25, 4, 0.25, '×'), ...COLF],
  heads: [SEL('pattern', 'Own movement', HPATTERNS), RG('count', 'Heads', 1, 12, 1, ''), RG('gap', 'Gap', 0.5, 6, 0.5, ' m'), RG('spread', 'Beam angle', 2, 30, 1, '°'), RG('tilt', 'Tilt', -85, 85, 1, '°'), RG('speed', 'Speed', 0.25, 4, 0.25, '×'), ...COLF],
  tubes: [SEL('pattern', 'Own pattern', TPATTERNS), RG('count', 'Tubes', 1, 16, 1, ''), RG('gap', 'Gap', 0.3, 3, 0.1, ' m'), RG('h', 'Tube height', 1, 12, 0.5, ' m'), ...COLF],
  strobe: [RG('count', 'Strobes', 1, 16, 1, ''), RG('gap', 'Gap', 0.5, 6, 0.5, ' m')],
  blinder: [RG('count', 'Blinders', 1, 12, 1, ''), RG('gap', 'Gap', 0.5, 8, 0.5, ' m'), { key: 'color', label: 'Color', type: 'color' }],
  screen: [SEL('content', 'Own content', CONTENTS), { key: 'text', label: 'Text', type: 'text' }, RG('w', 'Width', 1, 30, 0.5, ' m'), RG('h', 'Screen height', 0.5, 14, 0.5, ' m'), { key: 'edge', label: 'Light the edges', type: 'check' }, SEL('driver', 'Follows', DRIVERS)],
  // Gap tops out at 20, not the mockup's 10: its own Laser hall places two jets
  // 18 m apart, and a built-in outside its own slider fails sanitizeStage's clamp.
  co2: [RG('count', 'Jets', 1, 12, 1, ''), RG('gap', 'Gap', 0.5, 20, 0.5, ' m'), RG('h', 'Jet height', 2, 12, 0.5, ' m')],
  flame: [RG('count', 'Flame heads', 1, 12, 1, ''), RG('gap', 'Gap', 0.5, 10, 0.5, ' m'), RG('h', 'Flame height', 1, 10, 0.5, ' m')],
  spark: [RG('count', 'Fountains', 1, 12, 1, ''), RG('gap', 'Gap', 0.5, 10, 0.5, ' m'), RG('h', 'Fountain height', 1, 8, 0.5, ' m')],
  mirrorball: [RG('w', 'Ball size', 0.3, 2, 0.1, ' m'), RG('count', 'Pin spots', 1, 4, 1, ''), RG('speed', 'Spin speed', 0.25, 4, 0.25, '×'), { key: 'color', label: 'Pin spot color', type: 'color', hint: "Used when a cue plays the fixture's own colors, as the AI's break does." }],
  pixelbar: [SEL('pattern', 'Own pattern', TPATTERNS), RG('w', 'Length', 1, 8, 0.5, ' m'), RG('speed', 'Speed', 0.25, 4, 0.25, '×'), ...COLF],
  par: [RG('count', 'Cans', 1, 24, 1, ''), RG('gap', 'Gap', 0.5, 6, 0.5, ' m'), RG('tilt', 'Tilt', -90, 30, 1, '°'), RG('spread', 'Beam angle', 10, 60, 1, '°'), ...COLF],
  followspot: [RG('spread', 'Iris', 2, 20, 1, '°'), { key: 'color', label: 'Color', type: 'color' }],
  confetti: [RG('count', 'Cannons', 1, 8, 1, ''), RG('gap', 'Gap', 0.5, 20, 0.5, ' m'), RG('h', 'Throw height', 4, 20, 0.5, ' m')],
  lowfog: [RG('w', 'Width', 4, 40, 1, ' m'), RG('d', 'Depth', 2, 20, 1, ' m'), RG('density', 'Thickness', 0.1, 1, 0.05, '')],
  riser: [RG('w', 'Width', 1, 20, 0.5, ' m'), RG('d', 'Depth', 1, 10, 0.5, ' m'), RG('h', 'Height', 0.2, 3, 0.1, ' m')],
  catwalk: [RG('w', 'Width', 1, 6, 0.5, ' m'), RG('d', 'Length', 2, 40, 0.5, ' m'), RG('h', 'Height', 0.3, 2, 0.1, ' m')],
  tower: [RG('w', 'Width', 1, 4, 0.5, ' m'), RG('d', 'Depth', 1, 4, 0.5, ' m'), RG('h', 'Height', 2, 20, 0.5, ' m')],
  frontfill: [...AIMED],
  delaytower: [...AIMED],
};

export const ADD_GROUPS: [string, [ItemKind, string][]][] = [
  ['Structure', [['deck', 'Stage deck'], ['booth', 'DJ booth'], ['barrier', 'Barrier'], ['truss', 'Truss'], ['crowd', 'Crowd area'], ['riser', 'Riser'], ['catwalk', 'Catwalk'], ['tower', 'Tower']]],
  ['Sound', [['speaker', 'Line array'], ['sub', 'Subs'], ['frontfill', 'Front fill'], ['delaytower', 'Delay tower']]],
  ['Light', [['laser', 'Laser'], ['heads', 'Moving heads'], ['tubes', 'Light tubes'], ['strobe', 'Strobes'], ['blinder', 'Blinders'], ['screen', 'Screen'], ['mirrorball', 'Mirror ball'], ['pixelbar', 'Pixel bar'], ['par', 'PAR wash'], ['followspot', 'Followspot']]],
  ['Effects', [['co2', 'CO2 jets'], ['flame', 'Flames'], ['spark', 'Cold sparks'], ['confetti', 'Confetti'], ['lowfog', 'Low fog']]],
];

// Mockup L1649: the Room sliders' ends.
export const ROOM_LIMITS = { w: [8, 120], d: [10, 140], h: [3, 60] } as const;

// ── Limits ─────────
const MAX_ITEMS = 200;
const MAX_USER_STAGES = 50;
const NAME_MAX_CHARS = 60;
const STAGE_NAME_MAX_CHARS = 40;
const TEXT_MAX_CHARS = 24;
export const GROUP_MAX_CHARS = 40;
const POS_LIMIT_M = 200;
const YAW_LIMIT_DEG = 180;
const HEIGHT_LIMIT_M = 80;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const DEFAULT_ROOM: Room = { w: 48, d: 58, h: 18, z0: -24 };
const DEFAULT_HAZE = 0.7;
const FALLBACK_ID = 'festival';

// ── Small helpers ─────────
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string, n: number): string => (typeof v === 'string' ? v.slice(0, n) : d);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The smallest `kind-N` nobody holds. Item ids only need to be unique inside
 *  one stage, and short ids keep the JSON pane readable. */
function freshId(kind: string, taken: ReadonlySet<string>): string {
  let n = 1;
  while (taken.has(`${kind}-${n}`)) n++;
  return `${kind}-${n}`;
}

// ── Built-in stages ─────────
// Each stage builds its items through a local counter, so a built-in's ids are
// the same on every launch (a stored selection can name one) and so a mirror
// pair never shares an id.
function builder() {
  const taken = new Set<string>();
  const add = (it: StageItem): StageItem => { taken.add(it.id); return it; };
  const mk = (kind: ItemKind, o: Partial<StageItem>): StageItem =>
    add({ ...DEF[kind], ...o, kind, id: freshId(kind, taken) });
  const pair = (kind: ItemKind, o: Partial<StageItem>): StageItem[] => {
    const a = mk(kind, { ...o, name: (o.name as string) + ' L' });
    return [a, add(mirrorItem(a, taken))];
  };
  return { mk, pair };
}

const swapSide = (n: string): string =>
  / L$/.test(n) ? n.replace(/ L$/, ' R') : / R$/.test(n) ? n.replace(/ R$/, ' L') : n + ' mirror';

/** The same thing on the other side of the room. `|| 0` because negating zero
 *  gives -0, which JSON drops to 0 and a deep-equal does not. */
export function mirrorItem(it: StageItem, taken: ReadonlySet<string>): StageItem {
  return { ...it, id: freshId(it.kind, taken), x: -it.x || 0, yaw: -it.yaw || 0, flip: !it.flip, name: swapSide(it.name) };
}

function stageOf(id: string, name: string, pal: PaletteId, room: Room, haze: number, items: StageItem[]): Stage {
  return { v: 1, id, name, room, pal, haze, items };
}

function festivalStage(): Stage {
  const { mk, pair } = builder();
  return stageOf('festival', 'Festival main stage', 'neon', { w: 64, d: 70, h: 40, z0: -26 }, 0.7, [
    mk('deck', { x: 0, z: -20.5, w: 34, d: 11, h: 1.8 }),
    mk('booth', { x: 0, y: 1.8, z: -18, w: 3.6, d: 1.2, h: 1.05 }),
    mk('screen', { name: 'LED wall', x: 0, y: 7.6, z: -25.6, w: 20, h: 9.5, content: 'spectrum' }),
    ...pair('screen', { name: 'Side screen', x: -19, y: 8, z: -18.5, yaw: 18, w: 7.5, h: 4.2, content: 'title', edge: false }),
    mk('screen', { name: 'Booth front', x: 0, y: 2.33, z: -17.38, w: 3.3, h: 0.85, content: 'logo', edge: false, driver: 'kick' }),
    mk('truss', { name: 'Downstage truss', x: 0, y: 14, z: -16, w: 40 }),
    mk('truss', { name: 'Upstage truss', x: 0, y: 15.5, z: -23, w: 36 }),
    ...pair('speaker', { name: 'Line array', x: -21, y: 12.5, z: -15.5, count: 12, tilt: 10 }),
    mk('sub', { name: 'Sub row', x: 0, z: -14.2, count: 10, gap: 2.6 }),
    // 97 ms is acoustics.alignDelays for these: the 29.82 m from each hang,
    // 86.95 ms, plus the 10 ms that keeps the sound coming from the stage.
    // check:stage holds the two equal, so moving either says so.
    ...pair('delaytower', { name: 'Delay tower', x: -10, y: 9, z: 12, delayMs: 97 }),
    mk('barrier', { x: 0, z: -12.4, w: 44 }),
    mk('crowd', { x: 0, z: 10, w: 52, d: 44, density: 0.45 }),
    ...[-12, -4].flatMap((x) => pair('laser', { name: x < -8 ? 'Truss laser outer' : 'Truss laser inner', x, y: 13.6, z: -16, yaw: -8, tilt: -10, beams: 12, spread: 60, pattern: 'fan', colorMode: 'rainbow', driver: 'kick' })),
    ...pair('laser', { name: 'Upstage laser', x: -8, y: 15.1, z: -23, yaw: -12, tilt: 18, beams: 20, spread: 60, pattern: 'zigzag', colorMode: 'palette', driver: 'hats' }),
    ...pair('laser', { name: 'Lip laser', x: -2, y: 2, z: -15.2, yaw: -25, tilt: 14, beams: 24, spread: 60, pattern: 'fan', colorMode: 'rainbow', driver: 'kick' }),
    mk('heads', { name: 'Downstage heads', x: 0, y: 13.6, z: -16, count: 10, gap: 3.4, spread: 7, tilt: -55, pattern: 'fan', colorMode: 'two', color: '#ffffff', color2: '#7a6bff', driver: 'bass' }),
    mk('heads', { name: 'Upstage heads', x: 0, y: 15.1, z: -23, count: 8, gap: 3.6, spread: 6, tilt: 30, pattern: 'sweep', colorMode: 'palette', driver: 'hats' }),
    ...pair('tubes', { name: 'Tubes', x: -14, y: 1.8, z: -16, count: 6, gap: 0.9, h: 7, pattern: 'chase', colorMode: 'rainbow' }),
    mk('strobe', { x: 0, y: 13.4, z: -15.6, count: 8, gap: 4.6 }),
    mk('blinder', { x: 0, y: 2.1, z: -15.3, count: 4, gap: 7.4 }),
    mk('co2', { x: 0, y: 1.8, z: -24.4, count: 6, gap: 5.2, h: 9 }),
    mk('flame', { x: 0, y: 1.8, z: -15.8, count: 6, gap: 5.6, h: 6 }),
    mk('spark', { x: 0, y: 1.8, z: -15.4, count: 8, gap: 3.8, h: 4 }),
  ]);
}

function clubStage(): Stage {
  const { mk, pair } = builder();
  return stageOf('club', 'Club box', 'red', { w: 22, d: 30, h: 6.5, z0: -14 }, 0.75, [
    mk('deck', { x: 0, z: -12, w: 12, d: 4, h: 0.6 }),
    mk('booth', { x: 0, y: 0.6, z: -11.4, w: 3, d: 1, h: 1.05 }),
    mk('screen', { name: 'LED wall', x: 0, y: 3.4, z: -13.9, w: 11, h: 4.4, content: 'tunnel' }),
    mk('truss', { name: 'Ceiling pipe', x: 0, y: 6.2, z: -8, w: 18, legs: false }),
    ...pair('speaker', { name: 'Stack', x: -8, y: 2.1, z: -11, yaw: 12, count: 4, tilt: 0 }),
    mk('sub', { x: 0, z: -9.5, count: 4, gap: 1.4 }),
    mk('crowd', { x: 0, z: 3.5, w: 20, d: 24, density: 0.6 }),
    ...pair('laser', { name: 'Ceiling laser', x: -6, y: 6.1, z: -8, yaw: -10, tilt: -18, beams: 16, spread: 56, pattern: 'fan', colorMode: 'solid', color: '#39ff7a', driver: 'kick' }),
    mk('laser', { name: 'Wall laser', x: 0, y: 3.2, z: -13.6, tilt: 4, beams: 30, spread: 48, pattern: 'tunnel', colorMode: 'two', color: '#ff2a3d', color2: '#ff4fd8', driver: 'kick' }),
    mk('heads', { name: 'Ceiling heads', x: 0, y: 6.1, z: -8, count: 6, gap: 2.8, spread: 6, tilt: -65, pattern: 'ballyhoo', colorMode: 'two', color: '#ffffff', color2: '#ff3fb0', driver: 'hats' }),
    ...pair('tubes', { name: 'Wall tubes', x: -5.4, y: 0.6, z: -13.7, count: 4, gap: 0.7, h: 5.4, pattern: 'chase', colorMode: 'palette' }),
    mk('strobe', { x: 0, y: 6.2, z: -4, count: 4, gap: 4 }),
    mk('co2', { name: 'Booth CO2', x: 0, y: 1.65, z: -11, count: 2, gap: 3.8, h: 4 }),
  ]);
}

function roundStage(): Stage {
  const { mk, pair } = builder();
  return stageOf('round', 'Warehouse in the round', 'ice', { w: 40, d: 40, h: 9, z0: -20 }, 0.8, [
    mk('deck', { name: 'Riser', x: 0, z: 0, w: 6, d: 6, h: 0.9 }),
    mk('booth', { x: 0, y: 0.9, z: 0, w: 3, d: 1.1, h: 1.05 }),
    mk('screen', { name: 'Cube front', x: 0, y: 6.2, z: 2.6, w: 5, h: 2.6, content: 'spectrum' }),
    mk('screen', { name: 'Cube back', x: 0, y: 6.2, z: -2.6, yaw: 180, w: 5, h: 2.6, content: 'spectrum' }),
    mk('screen', { name: 'Cube left', x: -2.6, y: 6.2, z: 0, yaw: -90, w: 5, h: 2.6, content: 'wave' }),
    mk('screen', { name: 'Cube right', x: 2.6, y: 6.2, z: 0, yaw: 90, w: 5, h: 2.6, content: 'wave' }),
    mk('truss', { name: 'Truss front', x: 0, y: 8.4, z: 9, w: 24, legs: false }),
    mk('truss', { name: 'Truss back', x: 0, y: 8.4, z: -9, w: 24, legs: false }),
    ...pair('truss', { name: 'Truss side', x: -12, y: 8.4, z: 0, yaw: 90, w: 18, legs: false }),
    ...pair('speaker', { name: 'Stack back', x: -15, y: 3, z: -12, yaw: 50, count: 5, tilt: 2 }),
    ...pair('speaker', { name: 'Stack front', x: -15, y: 3, z: 12, yaw: 130, count: 5, tilt: 2 }),
    mk('crowd', { x: 0, z: 0, w: 36, d: 36, density: 0.5 }),
    ...pair('laser', { name: 'Corner laser back', x: -11, y: 8.1, z: -8.5, yaw: 52, tilt: -20, beams: 14, spread: 50, pattern: 'sheet', colorMode: 'palette', driver: 'level' }),
    ...pair('laser', { name: 'Corner laser front', x: -11, y: 8.1, z: 8.5, yaw: 128, tilt: -20, beams: 14, spread: 50, pattern: 'zigzag', colorMode: 'palette', driver: 'hats' }),
    mk('heads', { name: 'Heads back', x: 0, y: 8.1, z: -9, count: 6, gap: 3.6, spread: 6, tilt: -60, pattern: 'sweep', colorMode: 'two', color: '#ffffff', color2: '#7a6bff', driver: 'bass' }),
    mk('heads', { name: 'Heads front', x: 0, y: 8.1, z: 9, yaw: 180, count: 6, gap: 3.6, spread: 6, tilt: -60, pattern: 'sweep', colorMode: 'two', color: '#ffffff', color2: '#7a6bff', driver: 'bass' }),
    ...pair('tubes', { name: 'Riser tubes', x: -3.4, y: 0.9, z: 0, yaw: 90, count: 4, gap: 1.8, h: 4, pattern: 'chase', colorMode: 'palette' }),
    mk('strobe', { name: 'Strobes back', x: 0, y: 8.2, z: -9, count: 5, gap: 4.5 }),
    mk('strobe', { name: 'Strobes front', x: 0, y: 8.2, z: 9, count: 5, gap: 4.5 }),
    mk('spark', { x: 0, y: 0.9, z: 3.1, count: 3, gap: 2.2, h: 3 }),
  ]);
}

function hallStage(): Stage {
  const { mk, pair } = builder();
  return stageOf('hall', 'Laser hall', 'gold', { w: 48, d: 58, h: 18, z0: -24 }, 0.7, [
    mk('deck', { x: 0, z: -18.75, w: 26, d: 9.5, h: 1.4 }),
    mk('booth', { x: 0, y: 1.4, z: -16.6 }),
    mk('screen', { name: 'LED wall', x: 0, y: 6.4, z: -23.6, w: 16, h: 7.5, content: 'logo' }),
    mk('truss', { name: 'Front truss', x: 0, y: 11, z: -10, w: 30 }),
    mk('truss', { name: 'Back truss', x: 0, y: 11, z: -15, w: 30 }),
    ...pair('speaker', { name: 'Line array', x: -14.5, y: 9.5, z: -13.5, count: 8, tilt: 8 }),
    mk('barrier', { x: 0, z: -12.9, w: 28 }),
    mk('crowd', { x: 0, z: 6.5, w: 31, d: 38, density: 0.53 }),
    ...[-7.5, -4.5, -1.5].flatMap((x) => pair('laser', { name: 'Deck laser ' + (x < -6 ? 'outer' : x < -3 ? 'mid' : 'inner'), x, y: 1.6, z: -20, yaw: 15, tilt: 58, beams: 8, spread: 36, pattern: 'fan', speed: 0.5, colorMode: 'palette', driver: 'bass' })),
    ...[-9, -3].flatMap((x) => pair('laser', { name: x < -5 ? 'Truss laser outer' : 'Truss laser inner', x, y: 10.6, z: -15, yaw: -8, tilt: -12, beams: 10, spread: 60, pattern: 'chaos', colorMode: 'rainbow', driver: 'kick' })),
    mk('heads', { name: 'Front truss heads', x: 0, y: 10.6, z: -10, count: 8, gap: 3.2, spread: 7, tilt: -55, pattern: 'fan', colorMode: 'two', color: '#ffffff', color2: '#7a6bff', driver: 'bass' }),
    ...pair('tubes', { name: 'Tubes', x: -10.5, y: 1.4, z: -15, count: 6, gap: 0.9, h: 6.5, pattern: 'chase', colorMode: 'palette' }),
    mk('strobe', { x: 0, y: 10.8, z: -9.6, count: 6, gap: 4.4 }),
    mk('co2', { x: 0, y: 1.4, z: -14.6, count: 2, gap: 18, h: 7 }),
    mk('spark', { x: 0, y: 1.4, z: -14.5, count: 6, gap: 3.6, h: 3 }),
  ]);
}

export const BUILT_IN: Stage[] = [festivalStage(), clubStage(), roundStage(), hallStage()];
const BUILT_IN_IDS: ReadonlySet<string> = new Set(BUILT_IN.map((s) => s.id));

export const BUILT_IN_INFO: Record<string, { blurb: string; list: string[] }> = {
  festival: {
    blurb: 'An outdoor main stage: a 20 m LED wall, side screens showing the song title, two truss lines of lasers and moving heads, and flames, CO2 and sparks along the deck.',
    list: ['34 m deck with the booth center stage', '8 lasers, 18 moving heads, 12 tubes, 8 strobes, 4 blinders', '6 CO2 jets, 6 flame heads, 8 spark fountains', 'Hung line arrays, a sub row, two delay towers and a barrier pit'],
  },
  club: {
    blurb: 'A low club: beams end on the ceiling a few meters away, which is why clubs feel dense. Ground-stacked speakers, CO2 on the booth.',
    list: ['6.5 m ceiling, 22 m wide', '3 lasers, 6 moving heads, 8 tubes, 4 strobes', 'Two CO2 jets beside the booth', 'No barrier: the crowd is up to the deck'],
  },
  round: {
    blurb: 'The booth on a riser in the middle of the floor, a screen cube overhead and lasers from the four corners. The crowd is all round you.',
    list: ['Booth on a 6 m riser, crowd on every side', '4 corner lasers, 12 moving heads, 8 tubes, 10 strobes', 'A cube of four screens over the booth', 'Spark fountains at the riser edge'],
  },
  hall: {
    blurb: 'An indoor hall built around lasers: gold fans from the back of the deck, chaos lasers on the truss and white beams over the crowd. Sparks instead of flames.',
    list: ['26 m deck, two truss lines', '10 lasers, 8 moving heads, 12 tubes, 6 strobes', '2 CO2 jets and 6 spark fountains', 'Line arrays and a barrier'],
  },
};

// ── Editing ─────────
export function newItem(kind: ItemKind, taken: ReadonlySet<string>): StageItem {
  return { ...DEF[kind], kind, id: freshId(kind, taken) };
}

/** Mockup L1845: a copy one metre over, kept inside the room so it is never
 *  dropped somewhere the plan can't reach. */
export function duplicateItem(it: StageItem, room: Room, taken: ReadonlySet<string>): StageItem {
  return { ...it, id: freshId(it.kind, taken), name: it.name + ' copy', x: clamp(it.x + 1, -room.w / 2, room.w / 2) };
}

export function fixtureCount(s: Stage, kind: ItemKind): number {
  let n = 0;
  for (const it of s.items) if (it.kind === kind) n += it.count ?? 1;
  return n;
}

// ── Cleaning what comes back from storage ─────────
function cleanItem(raw: unknown, taken: Set<string>): StageItem | null {
  if (!isObj(raw)) return null;
  const kind = raw.kind;
  if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(DEF, kind)) return null;
  const k = kind as ItemKind;
  const def = DEF[k] as Record<string, unknown>;
  const specs = new Map(FIELDS[k].map((f) => [f.key, f]));
  const out: Record<string, unknown> = { ...def };

  // Only the keys a kind declares are ever read, so a stored extra can't
  // reach the renderer. Position and name are not sliders but are always
  // editable (the plan drags them).
  for (const key of Object.keys(def)) {
    const d = def[key], v = raw[key], f = specs.get(key);
    if (key === 'name') out.name = str(v, d as string, NAME_MAX_CHARS);
    else if (key === 'x' || key === 'z') out[key] = clamp(num(v, d as number), -POS_LIMIT_M, POS_LIMIT_M);
    else if (key === 'y') out.y = clamp(num(v, d as number), 0, HEIGHT_LIMIT_M);
    else if (key === 'yaw') out.yaw = clamp(num(v, d as number), -YAW_LIMIT_DEG, YAW_LIMIT_DEG);
    else if (!f) continue;
    else if (f.type === 'range') out[key] = clamp(num(v, d as number), f.min, f.max);
    else if (f.type === 'check') out[key] = typeof v === 'boolean' ? v : d;
    else if (f.type === 'color') out[key] = typeof v === 'string' && HEX_COLOR.test(v) ? v : d;
    else if (f.type === 'select') out[key] = f.options.some((o) => o[0] === v) ? v : d;
    else out[key] = str(v, d as string, TEXT_MAX_CHARS);
  }
  // Mirroring sets this on kinds that don't declare it, and it is not a field.
  if (typeof raw.flip === 'boolean') out.flip = raw.flip;
  // Not a field of any kind: it is a label pads target, so it is cleaned here and dropped when blank.
  if (typeof raw.group === 'string') {
    const g = raw.group.trim().slice(0, GROUP_MAX_CHARS);
    if (g) out.group = g;
  }

  const wanted = typeof raw.id === 'string' ? raw.id.slice(0, 40) : '';
  out.kind = k;
  out.id = wanted && !taken.has(wanted) ? wanted : freshId(k, taken);
  taken.add(out.id as string);
  return out as unknown as StageItem;
}

function cleanRoom(r: unknown): Room {
  const o = isObj(r) ? r : {};
  return {
    w: clamp(num(o.w, DEFAULT_ROOM.w), ROOM_LIMITS.w[0], ROOM_LIMITS.w[1]),
    d: clamp(num(o.d, DEFAULT_ROOM.d), ROOM_LIMITS.d[0], ROOM_LIMITS.d[1]),
    h: clamp(num(o.h, DEFAULT_ROOM.h), ROOM_LIMITS.h[0], ROOM_LIMITS.h[1]),
    z0: clamp(num(o.z0, DEFAULT_ROOM.z0), -80, 0),
  };
}

export function sanitizeStage(v: unknown): Stage | null {
  if (!isObj(v)) return null;
  const taken = new Set<string>();
  const items: StageItem[] = [];
  for (const raw of Array.isArray(v.items) ? v.items.slice(0, MAX_ITEMS) : []) {
    const it = cleanItem(raw, taken);
    if (it) items.push(it);
  }
  return {
    v: 1,
    id: str(v.id, '', 40) || 'stage-' + Math.random().toString(36).slice(2, 10),
    name: str(v.name, 'My stage', STAGE_NAME_MAX_CHARS),
    room: cleanRoom(v.room),
    pal: PALETTE_IDS.includes(v.pal as PaletteId) ? (v.pal as PaletteId) : 'neon',
    haze: clamp(num(v.haze, DEFAULT_HAZE), 0, 1),
    items,
  };
}

/** Never throws and never returns nothing: a store that fails to parse must
 *  still open the Stage window on a stage, not on a blank screen. */
export function sanitizeStore(v: unknown): StageStore {
  const o = isObj(v) && v.v === 1 ? v : {};
  const user: Stage[] = [];
  const ids = new Set<string>(BUILT_IN_IDS);
  for (const raw of Array.isArray(o.user) ? o.user.slice(0, MAX_USER_STAGES) : []) {
    const s = sanitizeStage(raw);
    if (!s) continue;
    // A user stage must not shadow a built-in, or "festival" would mean two things.
    if (ids.has(s.id)) s.id = 'stage-' + Math.random().toString(36).slice(2, 10);
    ids.add(s.id);
    user.push(s);
  }
  return {
    v: 1,
    currentId: typeof o.currentId === 'string' && ids.has(o.currentId) ? o.currentId : FALLBACK_ID,
    user,
    view: VIEW_IDS.includes(o.view as ViewId) ? (o.view as ViewId) : 'floor',
  };
}
