// Mixes what a person is doing with the pads over what the AI director is
// doing, lane by lane, before the fixture frame is computed.
// Import-free (bar `import type`) so check:stage can run it under plain node:
// the director's functions come in as `MixerDeps` rather than as imports.
import type { capFlash, createFlashCap, createFlashGate, FlashCap, FlashGate, LaneInfo, resolveLanes } from './director';
import type { ActiveCue, Cue, CueLook, CueTarget, LaneId, LaneLook, LaneModes, Lanes, Stage } from './types';

// ── Constants ─────────
/** A shot is one beat long, live or replayed, so a take sounds like it was played. */
export const SHOT_BEATS = 1;
/** Float slack on the beat grid: a release exactly on a beat hands back on that beat, not the next. */
const HANDBACK_SLACK_BEATS = 1e-9;
const STROBE_RATES: ReadonlySet<string> = new Set(['hit', 'beat', '8th', '16th', 'ramp']);
const FIRE_MODES: ReadonlySet<string> = new Set(['once', 'bar', 'beat']);

// ── Types ─────────
export interface MixerDeps {
  lanes: readonly LaneInfo[];
  resolveLanes: typeof resolveLanes;
  capFlash: typeof capFlash;
  createFlashCap: typeof createFlashCap;
  createFlashGate: typeof createFlashGate;
  /** The director's FIRE_WINDOW_S: how long a shot's fire is reported after it starts. */
  fireWindowS: number;
}

export interface MixerState {
  deps: MixerDeps;
  hitLanes: ReadonlySet<LaneId>;
  /** Every lane dark: what a You lane shows when nobody is playing it. */
  off: Lanes;
  out: Lanes;
  overrides: Map<string, LaneLook>;
  /** The one object stepMixer returns, refilled each call. */
  result: { lanes: Lanes; overrides: ReadonlyMap<string, LaneLook> };
  laneCap: FlashCap;
  itemCaps: Map<string, FlashCap>;
  gate: FlashGate;
  // Scratch, reused every frame so the 60 fps loop allocates nothing of its own.
  live: ActiveCue[];
  sel: ActiveCue[];
  seen: Set<string>;
  cuePool: Cue[];
  looks: LaneLook[];
  nCues: number;
  nLooks: number;
  subset: Cue[];
  cacheCue: ActiveCue[];
  cacheLook: LaneLook[];
}

export interface MixerInput {
  tS: number;
  beat: number;
  bpm: number;
  ai: Lanes;
  cues: readonly ActiveCue[];
  modes: LaneModes;
  fullStrobe: boolean;
}

export interface MixerOutput {
  lanes: Lanes;
  overrides: ReadonlyMap<string, LaneLook>;
}

// ── Cues and looks ─────────
/** The beat a released cue gives its lane back on: the next beat line, so a pad let go mid-beat is not cut off between beats. */
export const handbackBeat = (endBeat: number): number => Math.ceil(endBeat - HANDBACK_SLACK_BEATS);

function fillCue(c: Cue, lane: LaneId, look: CueLook, s: number, e: number, hit: boolean, id: string): Cue {
  const strobe = lane === 'strobes';
  c.id = id;
  c.lane = lane;
  c.s = s;
  c.e = e;
  c.lvl = look.lvl;
  // `pat` means a rate on strobes and a fire mode on hit lanes; the Cue has a field for each.
  c.pat = strobe || hit ? 'fixture' : look.pat;
  c.pal = look.pal;
  c.content = look.content;
  c.rate = strobe ? (STROBE_RATES.has(look.pat) ? (look.pat as Cue['rate']) : 'beat') : 'beat';
  c.fire = hit ? (FIRE_MODES.has(look.pat) ? (look.pat as Cue['fire']) : 'once') : 'once';
  c.speed = look.speed;
  return c;
}

/**
 * A human look as a Cue the director's `resolveLanes` understands, so strobe
 * intervals keep `strobeIntervalBeats` and speed reaches `LaneLook.speed`.
 * An unknown rate or fire mode falls back rather than reaching the lane:
 * 'ramp' is accepted only so a baked AI build keeps the director's strobe ramp.
 */
export function lookToCue(lane: LaneId, look: CueLook, s: number, e: number, hit: boolean, id: string): Cue {
  return fillCue({} as Cue, lane, look, s, e, hit, id);
}

/** The inverse of `lookToCue`, which baking an AI build into a take relies on. */
export function cueToLook(c: Cue, hit: boolean): CueLook {
  return {
    pat: c.lane === 'strobes' ? c.rate : hit ? c.fire : c.pat,
    pal: c.pal,
    lvl: c.lvl,
    content: c.content,
    speed: c.speed ?? 1,
  };
}

// ── Targets ─────────
/**
 * The item ids a cue lights, resolved when it starts. A lane is every item on
 * it, which is `null` rather than a list so a fixture added later is lit too.
 * A group or item that is gone resolves to `[]`: the pad lights nothing and
 * the caller can say why, instead of throwing or lighting another lane.
 */
export function resolveTarget(stage: Stage, t: CueTarget, lanes: readonly LaneInfo[]): string[] | null {
  if (t.kind === 'lane') return null;
  const info = lanes.find((l) => l.id === t.lane);
  const out: string[] = [];
  if (!info) return out;
  // Trimmed on both sides: a name typed with a trailing space is trimmed on reload, and a stored target must still match.
  const group = t.kind === 'group' ? t.group.trim() : '';
  for (const it of stage.items) {
    if (!info.kinds.includes(it.kind)) continue;
    if (t.kind === 'group' ? group !== '' && (it.group ?? '').trim() === group : it.id === t.itemId) out.push(it.id);
  }
  return out;
}

// ── Mixer ─────────
/**
 * Call on a track change and a stage change. The caps' `flashBeat` is in the
 * old track's beats: left alone, a new track's beat restarts near 0 and every
 * pad strobe stays dark until it passes the old track's last flash. The gate is
 * wall-clock seconds and stays (D8 counts seconds, whatever the track).
 * Item caps are dropped: they are keyed by the old stage's ids.
 */
export function resetMixer(s: MixerState): void {
  s.laneCap.flashBeat = -Infinity;
  s.itemCaps.clear();
}

export function createMixer(deps: MixerDeps): MixerState {
  const off = deps.resolveLanes([], 0, 120, false);
  const out: Lanes = { ...off }, overrides = new Map<string, LaneLook>();
  return {
    deps, hitLanes: new Set(deps.lanes.filter((l) => l.hit).map((l) => l.id)), off, out, overrides, result: { lanes: out, overrides },
    laneCap: deps.createFlashCap(), itemCaps: new Map(), gate: deps.createFlashGate(),
    live: [], sel: [], seen: new Set(), cuePool: [], looks: [], nCues: 0, nLooks: 0, subset: [],
    cacheCue: [], cacheLook: [],
  };
}

function takeLook(s: MixerState): LaneLook {
  if (s.nLooks === s.looks.length) {
    s.looks.push({ on: false, lvl: 0, pat: '', pal: null, content: '', age: 0, fires: [], flashAge: 0, speed: 1 });
  }
  return s.looks[s.nLooks++];
}

/** `dst` = `src`, with `first`'s fires ahead of them (the AI's shots, then the person's). */
function copyLook(dst: LaneLook, src: LaneLook, first: LaneLook | null): LaneLook {
  dst.on = src.on;
  dst.lvl = src.lvl;
  dst.pat = src.pat;
  dst.pal = src.pal;
  dst.content = src.content;
  dst.age = src.age;
  dst.flashAge = src.flashAge;
  dst.speed = src.speed;
  dst.fires.length = 0;
  if (first) for (const a of first.fires) dst.fires.push(a);
  for (const a of src.fires) dst.fires.push(a);
  return dst;
}

/** What `cues` (all on `lane`) make of that lane at this beat, through the director's own rules. */
function resolve(s: MixerState, cues: readonly ActiveCue[], lane: LaneId, hit: boolean, i: MixerInput): LaneLook {
  s.subset.length = 0;
  for (const a of cues) {
    if (s.nCues === s.cuePool.length) s.cuePool.push({} as Cue);
    // Held past its end until the next beat line, so the cue handed to the director runs to there.
    s.subset.push(fillCue(s.cuePool[s.nCues++], lane, a.look, a.startBeat, handbackBeat(a.endBeat), hit, a.key));
  }
  return s.deps.resolveLanes(s.subset, i.beat, i.bpm, i.fullStrobe)[lane];
}

/**
 * Strobe flashes through one shared gate, so the whole rig lets through at
 * most one flash per 1/3 s however many pads are out of phase (D8). Two
 * outputs starting a flash on the same frame are one flash to the eye, so the
 * second is not held against the first.
 */
function capStrobe(s: MixerState, cap: FlashCap, look: LaneLook, i: MixerInput): void {
  const g = s.gate;
  const sameFrame = g.letS === i.tS;
  if (sameFrame) g.letS = -Infinity;
  s.deps.capFlash(cap, g, look, i.tS, i.beat, i.bpm, i.fullStrobe);
  if (sameFrame && g.letS === -Infinity) g.letS = i.tS;
}

/**
 * Per lane: AI hands the lane to the director, You to the pads only, Mix lets a
 * live pad win until the next beat. State lanes replace (the latest start
 * wins); hit lanes add, so a pad never swallows a shot the AI is firing. The
 * result is valid until the next call: its lanes and map are reused.
 */
export function stepMixer(s: MixerState, i: MixerInput): MixerOutput {
  const { ai, beat, modes } = i;
  s.overrides.clear();
  s.nCues = 0;
  s.nLooks = 0;
  s.cacheCue.length = 0;
  s.cacheLook.length = 0;

  // One cue per key: a re-press replaces its cue, and a re-press that has
  // already ended must not hand the lane back to the cue it replaced.
  const live = s.live;
  live.length = 0;
  for (const c of i.cues) {
    if (c.startBeat > beat) continue;
    let dup = -1;
    for (let k = 0; k < live.length; k++) if (live[k].key === c.key) { dup = k; break; }
    if (dup < 0) live.push(c);
    else if (c.startBeat >= live[dup].startBeat) live[dup] = c;
  }
  // A lane's look hands back at the next beat line (R46), but a shot's fire is
  // reported for the director's fire window after it starts (R60), so a pad's
  // plume is as long as the AI's. Only hit lanes read such a tail.
  const windowBeats = s.deps.fireWindowS * i.bpm / 60;
  let n = 0;
  for (let k = 0; k < live.length; k++) {
    const c = live[k];
    if (beat < handbackBeat(c.endBeat) || (c.shot && s.hitLanes.has(c.lane) && beat - c.startBeat <= windowBeats)) live[n++] = c;
  }
  live.length = n;

  let touched = false;
  const out = s.out;
  for (const info of s.deps.lanes) {
    const id = info.id, hit = info.hit === true, mode = modes[id];
    out[id] = ai[id];
    if (mode === 'ai') continue;
    const base = mode === 'you' ? s.off[id] : ai[id];
    if (mode === 'you') {
      out[id] = base;
      touched = true;
    }

    // The whole lane.
    const sel = s.sel;
    sel.length = 0;
    let winner: ActiveCue | null = null;
    for (const c of live) {
      if (c.lane !== id || c.itemIds !== null) continue;
      if (hit) sel.push(c);
      else if (winner === null || c.startBeat >= winner.startBeat) winner = c;
    }
    if (winner !== null) sel.push(winner);
    if (sel.length > 0) {
      const h = resolve(s, sel, id, hit, i);
      if (hit) {
        if (h.on) {
          // AI shots first, then the person's: shift the person's up and fill the front.
          const n = h.fires.length, m = base.fires.length;
          h.fires.length = n + m;
          for (let k = n - 1; k >= 0; k--) h.fires[k + m] = h.fires[k];
          for (let k = 0; k < m; k++) h.fires[k] = base.fires[k];
          out[id] = h;
          touched = true;
        }
      } else if (h.on) {
        out[id] = h;
        touched = true;
      }
    }

    // Single items and groups. The more specific cue wins whatever its start: a
    // lane pad tapped later must not wipe out the group someone is holding.
    const seen = s.seen;
    seen.clear();
    for (const c of live) {
      if (c.lane !== id || c.itemIds === null) continue;
      for (const itemId of c.itemIds) {
        if (seen.has(itemId)) continue;
        seen.add(itemId);
        sel.length = 0;
        let best: ActiveCue | null = null;
        for (const d of live) {
          if (d.lane !== id || (d.itemIds !== null && !d.itemIds.includes(itemId))) continue;
          if (hit) sel.push(d);
          else if (d.itemIds !== null && (best === null || d.startBeat >= best.startBeat)) best = d;
        }
        let look: LaneLook | null = null;
        if (hit) {
          const h = resolve(s, sel, id, true, i);
          if (h.on) look = copyLook(takeLook(s), h, base);
        } else if (best !== null) {
          // One resolve per cue, shared by every item it names.
          let raw: LaneLook | null = null;
          for (let k = 0; k < s.cacheCue.length; k++) if (s.cacheCue[k] === best) raw = s.cacheLook[k];
          if (raw === null) {
            sel.length = 0;
            sel.push(best);
            raw = resolve(s, sel, id, false, i);
            s.cacheCue.push(best);
            s.cacheLook.push(raw);
          }
          look = copyLook(takeLook(s), raw, null);
        }
        if (look === null) continue;
        if (id === 'strobes') {
          let cap = s.itemCaps.get(itemId);
          if (cap === undefined) s.itemCaps.set(itemId, cap = s.deps.createFlashCap());
          capStrobe(s, cap, look, i);
        }
        s.overrides.set(itemId, look);
      }
    }
  }

  const lanes = touched ? out : ai;
  if (lanes.strobes.on) capStrobe(s, s.laneCap, lanes.strobes, i);
  s.result.lanes = lanes;
  return s.result;
}
