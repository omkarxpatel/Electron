// Turns the section into what each lane of lights is doing. The cue rules are
// the mockup's `autoCues`, so a later per-song timeline can reuse
// `sectionCues` and `resolveLanes` unchanged.
// Import-free (bar `import type`) so check:stage can run it under plain node.
import type { Cue, ItemKind, LaneId, LaneLook, Lanes, SectionId } from './types';

// ── Constants ─────────
export const CO2_COOLDOWN_BEATS = 32;
/** A hit lane keeps showing its last shot for this long after the cue ends. */
const HIT_TAIL_S = 2.5;
/** Shots older than this are not reported. */
export const FIRE_WINDOW_S = 2.2;
/** WCAG 2.3.1: at most 3 flashes a second, so the interval is at least 1/3 s. */
const MAX_FLASHES_PER_S = 3;
const MIN_FLASH_GAP_S = 1 / MAX_FLASHES_PER_S;
/**
 * Frames exactly 1/3 s apart can read a hair under it in rAF timestamps. At
 * 174 BPM capped flashes are 0.345 s apart, a third of the gaps land on 20
 * frames at 60 fps, and with no slack those flashes would drop at random.
 */
const FLASH_GAP_SLACK_S = 0.001;
/** Two flash starts closer than this in beats are one flash, seen again. */
const SAME_FLASH_BEATS = 1e-6;
/** A live ramp has no end to measure progress against, so it ramps over this. */
const RAMP_BEATS = 16;
/** How long before a build's (unknown) end the mockup starts its strobe ramp. */
const BUILD_STROBE_LEAD_BEATS = 16;
/** Old cues are kept this long after they end, for the tail of a hit lane. */
const KEEP_ENDED_CUES_BEATS = 16;
const NOT_FLASHING_S = 9;
const IDLE_BEAMS_LVL = 0.15;

// ── Lanes ─────────
export interface LaneInfo {
  id: LaneId;
  name: string;
  short: string;
  kinds: ItemKind[];
  hit?: boolean;
}

export const LANES: readonly LaneInfo[] = [
  { id: 'screens', name: 'Screens', short: 'Screens', kinds: ['screen'] },
  { id: 'lasers', name: 'Lasers', short: 'Lasers', kinds: ['laser'] },
  { id: 'beams', name: 'Moving heads', short: 'Heads', kinds: ['heads'] },
  { id: 'tubes', name: 'Light tubes', short: 'Tubes', kinds: ['tubes'] },
  { id: 'strobes', name: 'Strobes', short: 'Strobes', kinds: ['strobe', 'blinder'] },
  { id: 'co2', name: 'CO2 jets', short: 'CO2', kinds: ['co2'], hit: true },
  { id: 'flame', name: 'Flames', short: 'Flames', kinds: ['flame'], hit: true },
  { id: 'spark', name: 'Cold sparks', short: 'Sparks', kinds: ['spark'] },
  // Not in the mockup: the venue builder's six. Confetti fires shots as CO2 does.
  { id: 'mirrorball', name: 'Mirror ball', short: 'Ball', kinds: ['mirrorball'] },
  { id: 'pixels', name: 'Pixel bars', short: 'Pixels', kinds: ['pixelbar'] },
  { id: 'wash', name: 'PAR wash', short: 'Wash', kinds: ['par'] },
  { id: 'follow', name: 'Followspot', short: 'Follow', kinds: ['followspot'] },
  { id: 'confetti', name: 'Confetti', short: 'Confetti', kinds: ['confetti'], hit: true },
  { id: 'fog', name: 'Low fog', short: 'Fog', kinds: ['lowfog'] },
];
const HIT_LANES: ReadonlySet<LaneId> = new Set(LANES.filter((l) => l.hit).map((l) => l.id));

export const CUE_DEFAULTS = {
  lvl: 1, pat: 'fixture', pal: 'song', content: 'fixture', rate: 'beat', fire: 'once',
} as const satisfies Partial<Cue>;

// ── Section cues ─────────
/**
 * The mockup's `autoCues` for one section. `e` may be Infinity (live: the end
 * is unknown). The mockup's one end-relative cue is the build's strobe ramp,
 * which here runs from `s + 16` instead of `e - 16`. The last-drop extras
 * (16th strobes and a flame burst against `e`) are skipped: they need the end.
 * The mockup has none of the six lanes after `spark`; their cues are the
 * plan's, and follow each section's shape: the mirror ball only in a break,
 * where it reads, and confetti only at the second drop, so it is an event.
 */
export function sectionCues(type: SectionId, s: number, e: number, dropIndex: number, lastDrop: boolean): Cue[] {
  const out: Cue[] = [];
  const counts: Record<string, number> = {};
  const add = (lane: LaneId, cs: number, ce: number, o: Partial<Cue>): void => {
    if (!(ce > cs)) return;
    const n = counts[lane] ?? 0;
    counts[lane] = n + 1;
    out.push({ ...CUE_DEFAULTS, ...o, id: `${lane}:${type}:${s}:${n}`, lane, s: cs, e: ce });
  };
  switch (type) {
    case 'intro':
      add('screens', s, e, { content: 'title', lvl: 0.7 });
      add('beams', s, e, { pat: 'sweep', lvl: 0.45 });
      add('tubes', s, e, { pat: 'still', lvl: 0.35 });
      add('wash', s, e, { lvl: 0.4 });
      add('fog', s, e, { lvl: 0.6 });
      add('follow', s, e, { lvl: 0.7 });
      break;
    case 'build':
      add('screens', s, e, { content: 'tunnel', lvl: 0.85 });
      add('lasers', s, e, { pat: 'scan', lvl: 0.6 });
      add('beams', s, e, { pat: 'fan', lvl: 0.7 });
      add('tubes', s, e, { pat: 'chase', lvl: 0.7 });
      add('strobes', Number.isFinite(e) ? Math.max(s, e - BUILD_STROBE_LEAD_BEATS) : s + BUILD_STROBE_LEAD_BEATS, e, { rate: 'ramp', lvl: 0.9 });
      add('pixels', s, e, { pat: 'chase', lvl: 0.8 });
      add('wash', s, e, { lvl: 0.7 });
      add('fog', s, e, { lvl: 0.8 });
      add('follow', s, e, { lvl: 0.8 });
      break;
    case 'drop': {
      const pal = dropIndex > 0 ? 'songAlt' : 'song';
      add('screens', s, e, { content: dropIndex > 0 ? 'particles' : 'spectrum', pal });
      add('lasers', s, Math.min(e, s + 32), { pat: 'fixture', pal });
      if (e - s > 32) add('lasers', s + 32, e, { pat: 'chaos', pal });
      add('beams', s, e, { pat: 'ballyhoo', pal });
      add('tubes', s, e, { pat: 'chase', pal });
      add('strobes', s, s + 4, { rate: 'hit' });
      add('co2', s, s + 2, { fire: 'once' });
      if (dropIndex === 0) add('flame', s, Math.min(e, s + 32), { fire: 'bar' });
      else add('spark', s, Math.min(e, s + 32), {});
      add('pixels', s, e, { pat: 'chase', pal });
      add('wash', s, e, { pal });
      add('follow', s, e, {});
      if (dropIndex === 1) add('confetti', s, s + 2, { fire: 'once' });
      // lastDrop extras (16th strobes over the final 8 beats, a flame per beat
      // over the final 16) are placed against `e`, so a live section skips them.
      void lastDrop;
      break;
    }
    case 'break':
      add('screens', s, e, { content: 'wave', lvl: 0.6 });
      add('lasers', s, e, { pat: 'sheet', lvl: 0.35 });
      add('beams', s, e, { pat: 'still', pal: 'fixture', lvl: 0.3 });
      add('tubes', s, e, { pat: 'still', lvl: 0.25 });
      // The ball's own Pin spot color (R72): with the song's palette here, that
      // field did nothing under the AI, a control that lied.
      add('mirrorball', s, e, { lvl: 0.8, pal: 'fixture' });
      add('wash', s, e, { pal: 'fixture', lvl: 0.25 });
      add('follow', s, e, { lvl: 0.9 });
      add('fog', s, e, { lvl: 0.5 });
      add('pixels', s, e, { pat: 'still', lvl: 0.3 });
      break;
    default: // groove
      add('screens', s, e, { content: 'spectrum', lvl: 0.8 });
      add('lasers', s, e, { pat: 'fixture', lvl: 0.6 });
      add('beams', s, e, { pat: 'sweep', lvl: 0.6 });
      add('tubes', s, e, { pat: 'chase', lvl: 0.6 });
      add('pixels', s, e, { pat: 'chase', lvl: 0.6 });
      add('wash', s, e, { lvl: 0.5 });
  }
  return out;
}

// ── Strobe cap ─────────
/**
 * Beats between flashes for a rate, doubled until the flashes come no faster
 * than 3 a second (D8) unless `fullStrobe`. `hit` is a single flash, so it has
 * no interval. Without the doubling, 16ths at 174 BPM flash 11.6 times a second.
 */
export function strobeIntervalBeats(
  rate: Cue['rate'], relBeat: number, lenBeats: number, bpm: number, fullStrobe: boolean,
): number {
  let iv: number;
  switch (rate) {
    case 'hit': return Infinity;
    case '8th': iv = 0.5; break;
    case '16th': iv = 0.25; break;
    case 'ramp': {
      const f = relBeat / (Number.isFinite(lenBeats) ? lenBeats : RAMP_BEATS);
      iv = f < 0.5 ? 1 : f < 0.75 ? 0.5 : 0.25;
      break;
    }
    default: iv = 1;
  }
  if (fullStrobe) return iv;
  const min = bpm / (60 * MAX_FLASHES_PER_S);
  while (iv < min - 1e-9) iv *= 2;
  return iv;
}

function flashAge(c: Cue, beat: number, bpm: number, fullStrobe: boolean): number {
  const rel = beat - c.s;
  if (c.rate === 'hit') return rel * 60 / bpm;
  const len = c.e - c.s;
  const iv = strobeIntervalBeats(c.rate, rel, len, bpm, fullStrobe);
  return (rel - Math.floor(rel / iv + 1e-9) * iv) * 60 / bpm;
}

// ── Resolve ─────────
function offLook(): LaneLook {
  return { on: false, lvl: 0, pat: 'fixture', pal: null, content: 'fixture', age: 0, fires: [], flashAge: NOT_FLASHING_S, speed: 1 };
}

function offLanes(): Lanes {
  return Object.fromEntries(LANES.map((l) => [l.id, offLook()])) as Lanes;
}

/**
 * What every lane does at `beat`, given the cues. Among overlapping cues on a
 * lane the later start wins. The mockup also lets a hand-tuned cue beat any
 * auto cue (`(c.tuned ? 1e6 : 0) + c.s`); that priority goes in `rank` below
 * when per-song timelines exist.
 */
export function resolveLanes(cues: readonly Cue[], beat: number, bpm: number, fullStrobe: boolean): Lanes {
  const lanes = offLanes();
  const spb = 60 / bpm;
  const tailBeats = HIT_TAIL_S / spb;
  const best: Partial<Record<LaneId, { rank: number; c: Cue }>> = {};
  for (const c of cues) {
    const look = lanes[c.lane];
    if (HIT_LANES.has(c.lane)) {
      if (beat < c.s || beat >= c.e + tailBeats) continue;
      const iv = c.fire === 'bar' ? 4 : c.fire === 'beat' ? 1 : 1e9;
      for (let k = Math.floor((Math.min(beat, c.e - 1e-6) - c.s) / iv); k >= 0; k--) {
        const age = (beat - (c.s + k * iv)) * spb;
        if (age > FIRE_WINDOW_S) break;
        look.fires.push(age);
      }
      if (look.fires.length) {
        look.on = true;
        look.lvl = c.lvl;
        look.pat = c.pat; look.pal = c.pal; look.content = c.content;
        look.age = (beat - c.s) * spb;
        look.speed = c.speed ?? 1;
      }
      continue;
    }
    if (beat < c.s || beat >= c.e) continue;
    const rank = c.s; // tuned cues would add 1e6 here
    const cur = best[c.lane];
    if (!cur || rank > cur.rank) best[c.lane] = { rank, c };
  }
  for (const id of Object.keys(best) as LaneId[]) {
    const c = best[id]!.c;
    const look = lanes[id];
    look.on = true;
    look.lvl = c.lvl;
    look.pat = c.pat;
    look.pal = c.pal;
    look.content = c.content;
    look.age = (beat - c.s) * spb;
    look.speed = c.speed ?? 1;
  }
  if (lanes.strobes.on && best.strobes) lanes.strobes.flashAge = flashAge(best.strobes.c, beat, bpm, fullStrobe);
  return lanes;
}

// ── Director ─────────
export interface DirectorState {
  cues: Cue[];
  key: string;
  /** Start beat of the last CO2 cue that was let through; null before the first. */
  lastCo2Beat: number | null;
  /** Last start beat and beat seen, to notice a track change that nobody reported. */
  lastStartBeat: number;
  lastBeat: number;
  /** The strobe lane's onset state. Its beats go with a reset; its wall-clock times stay. */
  cap: FlashCap;
  /** Not cleared by a reset: D8 counts seconds, and a track change 0.1 s after a flash is still 0.1 s. */
  gate: FlashGate;
}

export function createDirector(): DirectorState {
  return {
    cues: [], key: '', lastCo2Beat: null, lastStartBeat: -Infinity, lastBeat: -Infinity,
    cap: createFlashCap(), gate: createFlashGate(),
  };
}

/**
 * Forget everything: call with resetSections when the track changes. Without
 * it the old track's open-ended cues outrank the new section's, and its CO2
 * cooldown (in the old track's beats) blocks the new track's first drop.
 */
export function resetDirector(s: DirectorState): void {
  s.cues = [];
  s.key = '';
  s.lastCo2Beat = null;
  s.lastStartBeat = -Infinity;
  s.lastBeat = -Infinity;
  // In beats, so it goes with them; the wall-clock flash times stay.
  s.cap.flashBeat = -Infinity;
}

// ── Strobe cap in seconds ─────────
/** One strobe output's onset state: the director's lane, or a mixer override. */
export interface FlashCap {
  /** Beat the newest flash this output asked for began on; a later one is a new flash. */
  flashBeat: number;
  /** Wall-clock seconds the flash being shown began, by the beat grid. It decays from here. */
  flashFromS: number;
}
/** When the last flash was let through, shared by every output the cap must hold together. */
export interface FlashGate {
  letS: number;
}
export const createFlashCap = (): FlashCap => ({ flashBeat: -Infinity, flashFromS: -Infinity });
export const createFlashGate = (): FlashGate => ({ letS: -Infinity });

/**
 * resolveLanes spaces flashes 1/3 s apart in BEATS, which is 1/3 s only while
 * the beat advances at exactly `bpm`. The live clock jumps: an acquisition
 * re-phase applies up to half a beat in one frame, a locked correction up to
 * 0.0375, and a jump across a flash's grid point starts that flash early. At
 * 87 BPM (where estimateTempo folds drum and bass) capped 16ths are 0.345 s
 * apart, and a +0.4-beat jump after each flash put 15 a second on the frame.
 *
 * So the strobe lane is re-timed on the wall clock. A new flash is let
 * through only if the last one was let through at least 1/3 s ago (unless
 * fullStrobe); one that comes sooner is dropped, not delayed, so the grid
 * stays on the beat. And a flash decays in seconds from when it began, so a
 * jump cannot age the one being shown and bring it back up a moment later.
 */
export function capFlash(cap: FlashCap, gate: FlashGate, look: LaneLook, tS: number, beat: number, bpm: number, fullStrobe: boolean): void {
  if (!look.on) return;
  const startBeat = beat - (look.flashAge * bpm) / 60;
  if (startBeat > cap.flashBeat + SAME_FLASH_BEATS) {
    cap.flashBeat = startBeat;
    if (fullStrobe || tS - gate.letS >= MIN_FLASH_GAP_S - FLASH_GAP_SLACK_S) {
      gate.letS = tS;
      cap.flashFromS = tS - look.flashAge;
    }
  }
  look.flashAge = tS - cap.flashFromS;
}

/**
 * `tS` is wall-clock seconds (the frame's rAF time): the strobe cap (D8) is
 * held in it as well as in beats, because beats can jump and seconds cannot.
 */
export function stepDirector(
  s: DirectorState,
  i: { tS: number; beat: number; bpm: number; section: SectionId | 'idle'; startBeat: number; dropIndex: number; fullStrobe: boolean },
): Lanes {
  const bpm = i.bpm > 0 ? i.bpm : 120;
  // A beat or section start that went backwards means a new track whose
  // reset was missed; carrying old state over would leave stale cues.
  if (i.section !== 'idle' && (i.startBeat < s.lastStartBeat || i.beat < s.lastBeat)) resetDirector(s);
  if (i.section === 'idle') {
    // Drop the cues so coming back from silence regenerates them.
    s.cues = [];
    s.key = '';
    const lanes = offLanes();
    const b = lanes.beams;
    b.on = true; b.lvl = IDLE_BEAMS_LVL; b.pat = 'sweep'; b.pal = 'song'; b.age = i.beat * 60 / bpm;
    return lanes;
  }
  s.lastStartBeat = i.startBeat;
  s.lastBeat = i.beat;
  const key = `${i.section}:${i.startBeat}:${i.dropIndex}`;
  if (key !== s.key) {
    s.key = key;
    // The old section ends where the new one starts, or its open-ended cues
    // would overlap the new ones forever. Hit lanes keep their tail past that.
    const kept: Cue[] = [];
    for (const c of s.cues) {
      if (c.s >= i.startBeat) continue;
      if (c.e + KEEP_ENDED_CUES_BEATS <= i.startBeat) continue;
      kept.push(c.e > i.startBeat ? { ...c, e: i.startBeat } : c);
    }
    for (const c of sectionCues(i.section, i.startBeat, Infinity, i.dropIndex, false)) {
      if (c.lane === 'co2') {
        const last = s.lastCo2Beat;
        if (last !== null && c.s - last < CO2_COOLDOWN_BEATS) continue;
        s.lastCo2Beat = c.s;
      }
      kept.push(c);
    }
    s.cues = kept;
  }
  const lanes = resolveLanes(s.cues, i.beat, bpm, i.fullStrobe);
  capFlash(s.cap, s.gate, lanes.strobes, i.tS, i.beat, bpm, i.fullStrobe);
  return lanes;
}
