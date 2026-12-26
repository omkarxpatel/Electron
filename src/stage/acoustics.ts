// The acoustic model behind the Sound tab (spec D17): what a listener at one
// spot hears from the rig, band by band, which box reaches them first, where
// the sound seems to come from, how clear it is, and the delay that lines a
// tower up behind the main hang. An estimate from where the speakers are, how
// they point and how loud they are, drawn on the plan. It is visual only and
// never touches the app's real audio.
//
// Import-free (bar `import type`) so check:stage runs it under plain node. It
// hears the points fixtures.soundSources resolves and does no row maths of its
// own: a third copy of the sub row's geometry would drift from the one the 3D
// rig and the plan draw, and the heatmap would show subs where none stand.
import type { SoundSource, Stage } from './types';

// ── Constants ─────────
export const SPEED_OF_SOUND_M_S = 343;
/** 2.915 ms a metre: every arrival and delay here is in it. */
export const MS_PER_M = 1000 / SPEED_OF_SOUND_M_S;
/** Where a standing listener's ears are, when a caller gives no height. */
export const EAR_HEIGHT_M = 1.7;
/**
 * Air absorption, about ISO 9613-1's at 8 kHz, 20 °C and 50 % RH. High band
 * only: at 1 kHz the same air takes about 0.005 dB a metre, which no plan
 * could show, while at 8 kHz it is what dulls the back of a field.
 */
export const AIR_HIGH_DB_PER_M = 0.1;
/** The most a box loses off axis: past it, what reaches the listener is the cabinet's spill, not its horn. */
export const OFF_AXIS_FLOOR_DB = -24;
/** Where a tower should land after its main: the precedence (Haas) effect keeps the sound coming from the stage while the tower makes it louder. */
export const HAAS_OFFSET_MS = 10;
/** A tower this far behind its main is heard as an echo, not as help. */
export const TOWER_LATE_MS = 30;
/** A source more than this under the loudest one's mid is masked: it gets no note and does not open the clarity window. */
export const AUDIBLE_DB = 15;
/** D50's early window: what arrives within it of the first sound adds to it; what comes later smears it. */
export const D50_WINDOW_MS = 50;
/** The sub band is summed at this one frequency, in pressure, so delay and polarity move it as they move a real sub. */
export const SUB_HZ = 60;
/** Every band's floor: a perfect cancellation reads as this, never as -Infinity. */
export const MIN_DB = -120;
/** How far off centre the image must be before a note says so: past "slightly", to one side. */
const IMAGE_SIDE_NOTE = 0.4;
/** The subs' sum this far under their power sum is a cancellation worth a note, not ordinary lobing. */
const SUB_CANCEL_NOTE_DB = 6;
/** The loudest box this far off axis means the listener is outside its coverage edge. */
const OFF_AXIS_NOTE_DB = -6;
/** The Delay field's top end (model.ts FIELDS, which this module cannot import; check:stage holds the two equal). */
const TOWER_DELAY_MAX_MS = 300;
/** The heatmap's default resolution: 4096 cells, each a hearing, recomputed only when the stage or the mode changes. */
const HEATMAP_CELLS_PER_SIDE = 64;
const DEG = Math.PI / 180;

// ── Bands ─────────
export type Band = 'sub' | 'low' | 'mid' | 'high';
export const BANDS: readonly Band[] = ['sub', 'low', 'mid', 'high'];

/**
 * Reference levels at 1 m on axis, per box for a line array and per unit for
 * a sub. Illustrative figures of the right order, not a datasheet: the hear
 * card says "estimate". A sub's mid and high are what leaks past its crossover.
 */
export const SOURCE_DB_1M: Readonly<Record<SoundSource['kind'], Readonly<Record<Band, number>>>> = {
  speaker: { sub: 106, low: 122, mid: 124, high: 121 },
  sub: { sub: 124, low: 110, mid: 70, high: 50 },
  frontfill: { sub: 90, low: 106, mid: 110, high: 108 },
  delaytower: { sub: 100, low: 118, mid: 120, high: 117 },
};

// ── Types ─────────
/** One item as heard from the listener's spot. A sub row is one, at its first unit's arrival, with its units summed. */
export interface Arrival {
  itemId: string;
  name: string;
  ms: number;
  db: Record<Band, number>;
}

/**
 * What a listener hears at one spot. `db` is each band summed over the rig.
 * `arrivals` is one per item, earliest first. `firstId` is the first item loud
 * enough to be heard (null with nothing to hear). `image` runs from -1, all
 * from the left, to +1, all from the right, for a listener facing the stage
 * (-z). `clarity` is D50, from 0 to 100. `notes` are plain sentences.
 */
export interface Hearing {
  db: Record<Band, number>;
  arrivals: Arrival[];
  firstId: string | null;
  image: number;
  clarity: number;
  notes: string[];
}

/** What one source delivers to the listener. */
interface Reach {
  s: SoundSource;
  ms: number;
  /** This source alone, per band. */
  db: Record<Band, number>;
  /** The off-axis term on low, mid and high: 0 on axis, down to OFF_AXIS_FLOOR_DB. */
  offDb: number;
  /** The sine of its bearing for a listener facing -z: -1 hard left, +1 hard right. */
  side: number;
}

// ── One source ─────────
const power = (db: number): number => 10 ** (db / 10);
// NaN and -Infinity fail the comparison too, so a silent sum lands on the floor.
const floorDb = (db: number): number => (db > MIN_DB ? db : MIN_DB);

function reach(s: SoundSource, x: number, y: number, z: number): Reach {
  const dx = x - s.x, dy = y - s.y, dz = z - s.z, d = Math.hypot(dx, dy, dz);
  // A sub has no horn: it is heard the same way round in every band. A box's
  // own sub band is omnidirectional too, so the term never touches that band.
  let offDb = 0;
  if (s.kind !== 'sub' && d > 0) {
    // beamWorld's convention: yaw 0 faces +z, toward the crowd, and a positive
    // yaw turns toward +x; aim is up from level.
    const yaw = s.yawDeg * DEG, el = s.aimDeg * DEG, ce = Math.cos(el);
    const cos = (dx * Math.sin(yaw) * ce + dy * Math.sin(el) + dz * Math.cos(yaw) * ce) / d;
    const offDeg = Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
    offDb = Math.max(OFF_AXIS_FLOOR_DB, -6 * (offDeg / (s.coverageDeg / 2)) ** 2);
  }
  // Inverse square from 1 m: closer than that a box is no point source, and the figure would climb without limit.
  const base = s.levelDb + 10 * Math.log10(s.boxes) - 20 * Math.log10(Math.max(d, 1));
  const ref = SOURCE_DB_1M[s.kind], h = Math.hypot(dx, dz);
  return {
    s,
    ms: d * MS_PER_M + s.delayMs,
    db: { sub: ref.sub + base, low: ref.low + base + offDb, mid: ref.mid + base + offDb, high: ref.high + base + offDb - AIR_HIGH_DB_PER_M * d },
    offDb,
    // Straight overhead it is neither side.
    side: h > 1e-9 ? -dx / h : 0,
  };
}

const reachAll = (sources: readonly SoundSource[], x: number, y: number, z: number): Reach[] =>
  sources.map((s) => reach(s, x, y, z));

// ── Summing ─────────
/** Low, mid and high add in power: separate boxes playing music are uncorrelated there. */
function powerDb(rs: readonly Reach[], band: Band): number {
  let p = 0;
  for (const r of rs) p += power(r.db[band]);
  return floorDb(10 * Math.log10(p));
}

/**
 * The sub band adds in pressure at SUB_HZ, each source's phase from its
 * arrival and its sign from its polarity. Summed in power, two subs could
 * never cancel, and a sub's Delay and Flip polarity would change nothing the
 * plan could show.
 */
function coherentSubDb(rs: readonly Reach[]): number {
  let re = 0, im = 0;
  for (const r of rs) {
    const a = (r.s.invert ? -1 : 1) * 10 ** (r.db.sub / 20), ph = (2 * Math.PI * SUB_HZ * r.ms) / 1000;
    re += a * Math.cos(ph);
    im += a * Math.sin(ph);
  }
  return floorDb(10 * Math.log10(re * re + im * im));
}

const bandsOf = (rs: readonly Reach[]): Record<Band, number> =>
  ({ sub: coherentSubDb(rs), low: powerDb(rs, 'low'), mid: powerDb(rs, 'mid'), high: powerDb(rs, 'high') });

/**
 * The earliest arrival among the sources within AUDIBLE_DB of the loudest
 * mid, or -1 with none. ISO 3382-1 starts an impulse response where it rises
 * out of the noise, not at its first sample: a sub unit's mid, tens of dB
 * under the mains, would otherwise open the clarity window in the pit and
 * read the front of every stage as mud.
 */
function firstAudible(rs: readonly Reach[]): number {
  let loud = -Infinity, first = -1;
  for (const r of rs) if (r.db.mid > loud) loud = r.db.mid;
  for (let i = 0; i < rs.length; i++) {
    if (rs[i].db.mid >= loud - AUDIBLE_DB && (first < 0 || rs[i].ms < rs[first].ms)) first = i;
  }
  return first;
}

/** D50: the share of mid power arriving within D50_WINDOW_MS of the first audible arrival, as 0 to 100. */
function clarityOf(rs: readonly Reach[], first: number): number {
  if (first < 0) return 0;
  const t0 = rs[first].ms;
  let early = 0, all = 0;
  for (const r of rs) {
    const p = power(r.db.mid);
    all += p;
    if (r.ms - t0 <= D50_WINDOW_MS) early += p;
  }
  return all > 0 ? (100 * early) / all : 0;
}

/** Σ p·side / Σ p over mid power. A mirrored pair cancels exactly on its centre line, because each side's terms are computed identically. */
function imageOf(rs: readonly Reach[]): number {
  let num = 0, den = 0;
  for (const r of rs) {
    const p = power(r.db.mid);
    num += p * r.side;
    den += p;
  }
  return den > 0 ? num / den : 0;
}

function arrivalsOf(rs: readonly Reach[]): Arrival[] {
  const byItem = new Map<string, Reach[]>();
  for (const r of rs) {
    const g = byItem.get(r.s.id);
    if (g) g.push(r);
    else byItem.set(r.s.id, [r]);
  }
  const out: Arrival[] = [];
  for (const g of byItem.values()) {
    let ms = Infinity;
    for (const r of g) if (r.ms < ms) ms = r.ms;
    out.push({ itemId: g[0].s.id, name: g[0].s.name, ms, db: bandsOf(g) });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

// ── Delay towers ─────────
/** The main a tower lines up with: the nearest line array to it, or -1 with none. */
function nearestMain(sources: readonly SoundSource[], t: SoundSource): number {
  let best = -1, bestM = Infinity;
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    if (s.kind !== 'speaker') continue;
    const m = Math.hypot(s.x - t.x, s.y - t.y, s.z - t.z);
    if (m < bestM) { bestM = m; best = i; }
  }
  return best;
}

/**
 * The main's own delay counts: without it, Align behind a delayed main would
 * leave the tower early, and its note would ask for the value it already has.
 */
const alignedTo = (main: SoundSource, t: SoundSource): number =>
  Math.round((main.delayMs + Math.hypot(main.x - t.x, main.y - t.y, main.z - t.z) * MS_PER_M + HAAS_OFFSET_MS) * 10) / 10;

/** The delay that lands a tower HAAS_OFFSET_MS after its nearest main, to 0.1 ms; null for no such tower or no main. */
export function alignedDelayMs(sources: readonly SoundSource[], towerId: string): number | null {
  const t = sources.find((s) => s.id === towerId && s.kind === 'delaytower');
  if (!t) return null;
  const m = nearestMain(sources, t);
  return m < 0 ? null : alignedTo(sources[m], t);
}

/** Every delay tower set to alignedDelayMs, clamped to its field. The same stage back when nothing moves, so a no-op Align is no edit. */
export function alignDelays(stage: Stage, sources: readonly SoundSource[]): Stage {
  let changed = false;
  const items = stage.items.map((it) => {
    if (it.kind !== 'delaytower') return it;
    const ms = alignedDelayMs(sources, it.id);
    if (ms === null) return it;
    const v = Math.min(TOWER_DELAY_MAX_MS, ms);
    if (v === it.delayMs) return it;
    changed = true;
    return { ...it, delayMs: v };
  });
  return changed ? { ...stage, items } : stage;
}

// ── Notes ─────────
function notesOf(rs: readonly Reach[], sources: readonly SoundSource[], db: Record<Band, number>, image: number): string[] {
  let loud = -1;
  for (let i = 0; i < rs.length; i++) if (loud < 0 || rs[i].db.mid > rs[loud].db.mid) loud = i;
  if (loud < 0) return [];
  const heard = rs[loud].db.mid - AUDIBLE_DB;
  // Δ is a tower's arrival here less its main's. An inaudible tower is masked,
  // so its timing is nothing a listener could hear, and it gets no note.
  const late: string[] = [], early: string[] = [];
  for (const r of rs) {
    if (r.s.kind !== 'delaytower' || r.db.mid < heard) continue;
    const m = nearestMain(sources, r.s);
    if (m < 0) continue;
    const delta = r.ms - rs[m].ms, set = Math.round(alignedTo(sources[m], r.s));
    if (delta > TOWER_LATE_MS) late.push(`${r.s.name} arrives ${Math.round(delta - HAAS_OFFSET_MS)} ms late: set it to ${set} ms.`);
    else if (delta < 0) early.push(`${r.s.name} arrives ${Math.round(-delta)} ms before the stage, so the sound seems to come from it. Set it to ${set} ms.`);
  }
  const notes = [...late, ...early];
  if (Math.abs(image) >= IMAGE_SIDE_NOTE) notes.push(`You hear mostly the ${image < 0 ? 'left' : 'right'} speakers here.`);
  if (db.sub < powerDb(rs, 'sub') - SUB_CANCEL_NOTE_DB) notes.push("The subs cancel each other here. Try changing a sub's delay or polarity.");
  if (rs[loud].offDb < OFF_AXIS_NOTE_DB) notes.push("You're outside the main speakers' coverage, so the highs are dull here.");
  return notes;
}

// ── Hearing ─────────
/** What a listener at `at` hears. `y` is ear height unless given. */
export function hearAt(sources: readonly SoundSource[], at: { x: number; z: number; y?: number }): Hearing {
  const rs = reachAll(sources, at.x, at.y ?? EAR_HEIGHT_M, at.z);
  const db = bandsOf(rs), first = firstAudible(rs), image = imageOf(rs);
  return {
    db,
    arrivals: arrivalsOf(rs),
    firstId: first < 0 ? null : rs[first].s.id,
    image,
    clarity: clarityOf(rs, first),
    notes: notesOf(rs, sources, db, image),
  };
}

/**
 * The room at ear height, on a grid of square cells at most `maxCells` a side.
 * Cell (col, row) covers x0 + col·cellM to the next, and z0 + row·cellM the
 * same way, heard at its centre; `values[row·cols + col]` is the mid band in
 * dB for `level`, and D50 clarity (0 to 100) for `clarity`.
 */
export function heatmap(
  stage: Stage, sources: readonly SoundSource[], mode: 'level' | 'clarity', maxCells = HEATMAP_CELLS_PER_SIDE,
): { cols: number; rows: number; x0: number; z0: number; cellM: number; values: Float32Array } {
  const r = stage.room, n = Math.max(1, Math.floor(maxCells));
  const x0 = -r.w / 2, z0 = r.z0, cellM = Math.max(r.w, r.d) / n;
  // The epsilon keeps a side that divides exactly from rounding up to n + 1.
  const cols = Math.min(n, Math.max(1, Math.ceil(r.w / cellM - 1e-9)));
  const rows = Math.min(n, Math.max(1, Math.ceil(r.d / cellM - 1e-9)));
  const values = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const rs = reachAll(sources, x0 + (i + 0.5) * cellM, EAR_HEIGHT_M, z0 + (j + 0.5) * cellM);
      values[j * cols + i] = mode === 'level' ? powerDb(rs, 'mid') : clarityOf(rs, firstAudible(rs));
    }
  }
  return { cols, rows, x0, z0, cellM, values };
}
