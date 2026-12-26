// What every fixture should be doing this frame, as plain data (spec D10).
// This is the decision half of the mockup's fixture logic (mockup L942-L1146:
// drive, doLaser, doHeads, doTubes, doStrobe, doFx, doScreen) with every
// three.js write taken out. The 3D preview draws only from the frame it
// returns, and a DMX or laser output later reads the same frame, so the two
// can never show different shows. The beam geometry lives here too, so a laser
// output blanks audience-scanning beams with the maths the Safety zone draws.
// Import-free (bar `import type`) so check:stage can run it under plain node.
import type {
  BeamState, Driver, Features, FixtureFrame, FixtureState, LaneLook, Lanes, Rgb, Room, SoundSource, Stage, StageItem, Toggles,
} from './types';

// ── Constants ─────────
export const PIXELS_PER_TUBE = 16;
export const PIXELS_PER_BAR = 24;
/** One turn of the mirror ball in 8 bars. */
export const MIRROR_DEG_PER_BEAT = 11.25;
const DEG = Math.PI / 180;
// Below these the mockup draws nothing, so the frame reports the fixture dark.
const BEAM_MIN_LEVEL = 0.004; // doLaser and doHeads, I0 < .004
const TUBE_MIN_LEVEL = 0.003; // emitTube, I < .003
const STROBE_MIN_LEVEL = 0.01; // doStrobe, I < .01
const SCREEN_MIN_LEVEL = 0.01; // doScreen, br <= .01
/** A sheet is a wall of light, so the mockup runs it under half power. */
const SHEET_LEVEL = 0.45;
/** doStrobe's flash decay per second of flashAge. A strobe is gone well inside
 *  the 1/3 s cap (D8); a blinder fades warm and slow. */
const STROBE_DECAY_PER_S = 28;
const BLINDER_DECAY_PER_S = 3.2;
const DEFAULT_BLINDER_COLOR = '#ffb357';
/** How long one shot keeps emitting: the mockup's jet D and flameJet D (L1076, L1083). Confetti emits as CO2. */
const CO2_EMIT_S = 1;
const FLAME_EMIT_S = 0.85;
/** The Safety zone: a beam under this height over a crowd area scans the audience. */
const AUDIENCE_SAFE_HEIGHT_M = 3;
// rayLen (L945) and its ROOM (L882): beams stop at the room's surfaces.
const MAX_BEAM_M = 90;
const MIN_BEAM_M = 0.2;
const FLOOR_M = 0.02;
const BACK_WALL_INSET_M = 0.05;
/** Hex colours parsed so far. Album palettes change per track; past this the cache starts over. */
const HEX_CACHE_MAX = 256;
/** A mirror ball's pin spots hang this far out from it, and this far below, aimed up at it. */
const MIRROR_SPOT_OUT_M = 4;
const MIRROR_SPOT_DROP_M = 2;
/** A followspot aims at a DJ's face, this high over what they stand on. */
const FOLLOW_EYE_M = 1.7;
/** With no booth or deck to find, it aims this far in from the back wall. */
const FOLLOW_NO_STAGE_INSET_M = 5;
/**
 * A sound item's aim, coverage and level when it leaves them off: model.ts
 * DEF's, which this module cannot import and stay runnable in check:stage.
 * check:stage holds the two equal, so a default changed in one place says so.
 */
const SOUND_DEFAULTS = {
  speaker: { aimDeg: -5, coverageDeg: 90, levelDb: 0 },
  frontfill: { aimDeg: -10, coverageDeg: 90, levelDb: -6 },
  delaytower: { aimDeg: -5, coverageDeg: 70, levelDb: -3 },
} as const;
/** A sub has no horn to aim: the acoustic model hears every sub unit the same way round. */
const SUB_COVERAGE_DEG = 360;

// ── Types ─────────
export type Vec3 = [number, number, number];
export interface BeamRay {
  origin: Vec3;
  dir: Vec3;
}
export interface FixtureInput {
  tS: number;
  beat: number;
  bpm: number;
  features: Features;
  lanes: Lanes;
  /** The song's palette, already picked (key, then album, then the stage's own). */
  palette: [string, string, string];
  toggles: Toggles;
  /**
   * A look for one item instead of its lane's: how a pad lights a group or a
   * single fixture. Keyed by item id; an id that is not on the stage is ignored.
   */
  overrides?: ReadonlyMap<string, LaneLook>;
}
type Pal = readonly [string, string, string];
type FixtureKind = FixtureState['kind'];
type LaserState = Extract<FixtureState, { kind: 'laser' }>;
type HeadsState = Extract<FixtureState, { kind: 'heads' }>;
type TubesState = Extract<FixtureState, { kind: 'tubes' }>;
type FlashState = Extract<FixtureState, { kind: 'strobe' | 'blinder' }>;
type EffectState = Extract<FixtureState, { kind: 'co2' | 'flame' | 'spark' | 'confetti' }>;
type ScreenState = Extract<FixtureState, { kind: 'screen' }>;
type MirrorState = Extract<FixtureState, { kind: 'mirrorball' }>;
type PixelBarState = Extract<FixtureState, { kind: 'pixelbar' }>;
type ParState = Extract<FixtureState, { kind: 'par' }>;
type FollowState = Extract<FixtureState, { kind: 'followspot' }>;

const FIXTURE_KINDS: ReadonlySet<string> = new Set<FixtureKind>([
  'laser', 'heads', 'tubes', 'strobe', 'blinder', 'screen', 'co2', 'flame', 'spark',
  'mirrorball', 'pixelbar', 'par', 'followspot', 'confetti', 'lowfog',
]);
/** Whether a kind is in the frame. The builder asks too: only a fixture has a light to solo or mute. */
export const isFixture = (k: string): k is FixtureKind => FIXTURE_KINDS.has(k);

// ── Small helpers ─────────
const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
// The mockup's `Math.max(1, it.count|0)`: a row always has at least one unit.
const unitCount = (it: StageItem): number => Math.max(1, (it.count ?? 0) | 0);
const beamCount = (it: StageItem): number => Math.max(1, (it.beams ?? 0) | 0);

/** rand01 (L557): a fixed hash, so a chaos laser draws the same figure every time. */
function rand01(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** hashStr (L558). for...of walks code points, as the mockup does, so an id
 *  with an emoji in it seeds the same chaos as it did there. */
function hashStr(s: string): number {
  let h = 7;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h;
}

// ── Colour ─────────
// The mockup's rgb, hsl and colorFor (L550-L571), writing into a given Rgb so
// a frame refilled 60 times a second makes no colour objects.
const hexCache = new Map<string, readonly [number, number, number]>();
function hexInto(o: Rgb, hex: string | undefined): Rgb {
  const key = hex ?? '';
  let c = hexCache.get(key);
  if (!c) {
    const n = parseInt(String(hex).slice(1), 16) || 0;
    c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    if (hexCache.size >= HEX_CACHE_MAX) hexCache.clear();
    hexCache.set(key, c);
  }
  o.r = c[0];
  o.g = c[1];
  o.b = c[2];
  return o;
}

function hslChannel(n: number, h: number, a: number, l: number): number {
  const k = (n + h * 12) % 12;
  return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
}
function hslInto(o: Rgb, h: number, s: number, l: number): Rgb {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  o.r = hslChannel(0, h, a, l);
  o.g = hslChannel(8, h, a, l);
  o.b = hslChannel(4, h, a, l);
  return o;
}

/** colorFor (L562). `pal` null means the fixture's own colours; `mb` is the
 *  movement beat (held by Freeze) and `beat` the live one, as in the mockup. */
function colorInto(o: Rgb, it: StageItem, i: number, p: number, pal: Pal | null, song: Pal, mb: number, beat: number): Rgb {
  const P = pal ?? song;
  switch (it.colorMode) {
    case 'two': return hexInto(o, pal ? P[((i % 2) + 2) % 2] : i % 2 ? it.color2 : it.color);
    case 'rainbow': return hslInto(o, p * 0.8 + mb * 0.004, 1, 0.55);
    case 'palette': return hexInto(o, P[((i % 3) + 3) % 3]);
    case 'beat': return hexInto(o, P[Math.floor(Math.max(0, beat) / 4) % 3]);
    default: return hexInto(o, pal ? P[0] : it.color);
  }
}

const altPal: [string, string, string] = ['', '', ''];
/**
 * cuePal (L561): where a lane's colours come from. Null means the fixture's
 * own. A named palette ('neon', ...) would need palette.ts's values, which this
 * module may not import; no auto cue names one, so until hand-tuned cues
 * (Phase 3) can, it reads as the song's.
 */
function lanePal(look: LaneLook, song: Pal): Pal | null {
  if (!look.on || look.pal === null || look.pal === 'fixture') return null;
  if (look.pal === 'songAlt') {
    altPal[0] = song[1];
    altPal[1] = song[0];
    altPal[2] = song[2];
    return altPal;
  }
  return song;
}

// ── Drivers and patterns ─────────
/** How hard the music is pushing a driver, 0 to 1 (`F[it.driver]` in the mockup). */
function driverLevel(f: Features, d: Driver | undefined): number {
  if (d === 'always') return 1;
  return d ? f[d] || 0 : 0;
}
/** drive (L943): a fixture never drops below 12% while its lane is lit. */
const drive = (it: StageItem, f: Features): number => 0.12 + 0.88 * Math.min(1, driverLevel(f, it.driver));
/** patOf (L1001): a lane's pattern, unless it says 'fixture' or is off; then the item's own. */
const patOf = (look: LaneLook, it: StageItem): string =>
  look.on && look.pat && look.pat !== 'fixture' ? look.pat : it.pattern ?? '';

// ── Lasers ─────────
function fillLaser(s: LaserState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const n = s.beams.length;
  const I0 = look.on && !x.toggles.blackout ? look.lvl * drive(it, x.features) : 0;
  const sp = Math.min(60, it.spread ?? 0) * DEG, h = sp / 2, base = (it.tilt ?? 0) * DEG;
  const b = mb * (it.speed ?? 1) * look.speed, seed = hashStr(it.id), pat = patOf(look, it), pal = lanePal(look, x.palette);
  const I = I0 < BEAM_MIN_LEVEL ? 0 : pat === 'sheet' ? I0 * SHEET_LEVEL : I0;
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) - 0.5 : 0;
    let az = 0, el = base;
    switch (pat) {
      case 'fan': {
        const open = 0.55 + 0.45 * Math.min(1, x.features.kick * 1.2 + 0.3);
        az = u * sp * open;
        el = base + 0.12 * Math.sin((b * Math.PI) / 4);
        break;
      }
      case 'cone': {
        const a = (i / n) * 2 * Math.PI + (b * Math.PI) / 4;
        az = Math.cos(a) * h;
        el = base + Math.sin(a) * h;
        break;
      }
      case 'tunnel': {
        const r = h * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin((b * Math.PI) / 2))), a = (i / n) * 2 * Math.PI - (b * Math.PI) / 8;
        az = Math.cos(a) * r;
        el = base + Math.sin(a) * r;
        break;
      }
      case 'scan':
        az = u * sp * 0.25 + Math.sin((b * Math.PI) / 2 + i * 0.6) * h * 0.75;
        el = base + 0.08 * Math.sin(b * Math.PI + i);
        break;
      case 'zigzag':
        az = u * sp;
        el = base + (i % 2 ? 1 : -1) * sp * 0.18 * Math.sin((b * Math.PI) / 2);
        break;
      case 'sheet':
        az = u * sp;
        el = base + 0.22 * Math.sin((b * Math.PI) / 8);
        break;
      case 'chaos': {
        // Each beam eases to a new random point on every beat, over the first fifth of it.
        const k = Math.floor(b), f = b - k, sm = Math.min(1, f * 5), e = sm * sm * (3 - 2 * sm);
        const ta = (rand01(seed + i * 131 + (k - 1) * 7919) - 0.5) * sp, tb = (rand01(seed + i * 131 + k * 7919) - 0.5) * sp;
        const ea = (rand01(seed + i * 733 + (k - 1) * 3571) - 0.5) * sp * 0.6, eb = (rand01(seed + i * 733 + k * 3571) - 0.5) * sp * 0.6;
        az = ta + (tb - ta) * e;
        el = base + ea + (eb - ea) * e;
        break;
      }
      default:
        az = u * sp;
    }
    az = clamp(az, -h, h);
    el = clamp(el, base - h, base + h);
    const bm = s.beams[i];
    bm.pan = az / DEG;
    bm.tilt = el / DEG;
    bm.dimmer = I;
    // flip reverses the rainbow along the fan, so a mirrored pair meets in the middle.
    colorInto(bm.color, it, i, it.flip ? 0.5 - u : u + 0.5, pal, x.palette, mb, x.beat);
  }
}

// ── Moving heads ─────────
function fillHeads(s: HeadsState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const n = s.heads.length;
  const I0 = look.on && !x.toggles.blackout ? look.lvl * drive(it, x.features) : 0;
  const base = (it.tilt ?? 0) * DEG, b = mb * (it.speed ?? 1) * look.speed, pat = patOf(look, it), pal = lanePal(look, x.palette);
  const dimmer = I0 < BEAM_MIN_LEVEL ? 0 : I0;
  for (let i = 0; i < n; i++) {
    // Unit i keeps its place in the row; flip only changes which part of the
    // pattern it plays, so a mirrored row moves as the reflection of the first.
    const u = n > 1 ? i / (n - 1) - 0.5 : 0, k = it.flip ? n - 1 - i : i;
    let pan = 0, tl = base;
    switch (pat) {
      case 'sweep':
        pan = Math.sin((b * Math.PI) / 4 + k * 0.35) * 0.5;
        tl = base + 0.15 * Math.cos((b * Math.PI) / 4 + k * 0.35);
        break;
      case 'fan':
        pan = u * 1.4 * (0.6 + 0.4 * Math.sin((b * Math.PI) / 8));
        break;
      case 'ballyhoo':
        pan = Math.sin(b * 0.9 + k * 1.7) * 0.7 + Math.sin(b * 0.37 + k) * 0.3;
        tl = base + Math.sin(b * 0.53 + k * 2.1) * 0.35;
        break;
    }
    const hd = s.heads[i];
    hd.pan = pan / DEG;
    hd.tilt = tl / DEG;
    hd.dimmer = dimmer;
    hd.zoom = it.spread ?? 0;
    colorInto(hd.color, it, k, k / Math.max(1, n - 1), pal, x.palette, mb, x.beat);
  }
}

// ── Light tubes ─────────
const LO: Rgb = { r: 0, g: 0, b: 0 };
const HI: Rgb = { r: 0, g: 0, b: 0 };
/**
 * doTubes' pattern for unit k of n (L1044), before the lane's level: a chase
 * running along the units every 2 beats of `b`, a pulse on the kick, or a
 * steady 0.8. Tubes and pixel bars both run it, so a pixel bar's chase is a
 * tube row's chase over 24 pixels and the two can never drift apart.
 */
function tubePattern(pat: string, k: number, n: number, b: number, dv: number, kick: number): number {
  if (pat === 'chase') {
    const ph = (((Math.max(0, b) / 2 - k / n) % 1) + 1) % 1;
    return dv * (0.2 + 0.8 * Math.exp(-ph * 4));
  }
  return pat === 'pulse' ? 0.25 + 0.75 * kick : 0.8;
}

/** doTubes (L1044). The mockup draws a tube as 3 segments on a lo-to-hi
 *  gradient; the frame samples the same gradient at 16 pixel centres. */
function fillTubes(s: TubesState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const n = s.tubes.length, dv = drive(it, x.features), pat = patOf(look, it), pal = lanePal(look, x.palette);
  const on = look.on && !x.toggles.blackout;
  for (let i = 0; i < n; i++) {
    const k = it.flip ? n - 1 - i : i;
    let I = on ? look.lvl * tubePattern(pat, k, n, mb * look.speed, dv, x.features.kick) : 0;
    if (I < TUBE_MIN_LEVEL) I = 0;
    const p = k / n;
    if (it.colorMode === 'two' && !pal) {
      hexInto(LO, it.color);
      hexInto(HI, it.color2);
    } else {
      colorInto(LO, it, k, p, pal, x.palette, mb, x.beat);
      if (it.colorMode === 'solid') {
        HI.r = LO.r;
        HI.g = LO.g;
        HI.b = LO.b;
      } else colorInto(HI, it, k + 1, p + 0.2, pal, x.palette, mb, x.beat);
    }
    const tube = s.tubes[i];
    for (let px = 0; px < PIXELS_PER_TUBE; px++) {
      const t = (px + 0.5) / PIXELS_PER_TUBE, c = tube[px];
      c.r = (LO.r + (HI.r - LO.r) * t) * I;
      c.g = (LO.g + (HI.g - LO.g) * t) * I;
      c.b = (LO.b + (HI.b - LO.b) * t) * I;
    }
  }
}

// ── Strobes and blinders ─────────
/**
 * doStrobe (L1056). The flash is the lane's flashAge decaying, and the
 * director spaces flashAge resets at least 1/3 s apart unless Full-speed
 * strobes is on, so the 3-a-second cap (D8) holds on what hardware receives.
 * Blinder, held, puts every unit at full: the mockup's Blinder is a white blast
 * over the whole rig (BL, L1952), and on a rig the blinders are that blast.
 */
function fillFlash(s: FlashState, it: StageItem, look: LaneLook, t: Toggles): void {
  const blind = s.kind === 'blinder';
  let I = 0;
  if (t.blackout) I = 0;
  else if (t.blinder) I = 1;
  else if (look.on) {
    I = look.lvl * Math.exp(-look.flashAge * (blind ? BLINDER_DECAY_PER_S : STROBE_DECAY_PER_S));
    if (I < STROBE_MIN_LEVEL) I = 0;
  }
  for (const u of s.units) {
    u.dimmer = I;
    if (blind) hexInto(u.color, it.color || DEFAULT_BLINDER_COLOR);
    else u.color.r = u.color.g = u.color.b = 1;
  }
}

// ── Effects ─────────
/**
 * doFx (L1069). CO2, flame and confetti lanes list every shot of the last
 * 2.2 s; the frame reports the newest, which is when the mockup stops drawing
 * one too, so `ageS` goes null after that. Confetti fires as CO2 does. Shots
 * overlap only for flames every bar above ~170 BPM, by a few hundredths of a
 * second. Sparks run for as long as their lane is on, aged from its start, as
 * the mockup's fountain is.
 */
function fillEffect(s: EffectState, look: LaneLook, blackout: boolean): void {
  let firing = false, age: number | null = null;
  if (look.on && !blackout) {
    if (s.kind === 'spark') {
      firing = true;
      age = look.age;
    } else if (look.fires.length > 0) {
      let newest = Infinity;
      for (const a of look.fires) if (a < newest) newest = a;
      age = newest;
      firing = newest < (s.kind === 'flame' ? FLAME_EMIT_S : CO2_EMIT_S);
    }
  }
  for (const u of s.units) {
    u.firing = firing;
    u.ageS = age;
  }
}

// ── Screens ─────────
/** doScreen (L1114): what the screen shows and how bright. The edge strip has
 *  no dimmer of its own, so its intensity is folded into its colour. */
function fillScreen(s: ScreenState, it: StageItem, look: LaneLook, x: FixtureInput): void {
  const on = look.on && !x.toggles.blackout;
  const content = on ? (look.content && look.content !== 'fixture' ? look.content : it.content ?? 'off') : 'off';
  const br = on ? look.lvl * (0.35 + 0.65 * Math.min(1, driverLevel(x.features, it.driver))) : 0;
  // The mockup returns before drawing the edge when the screen is dark.
  const lit = content !== 'off' && br > SCREEN_MIN_LEVEL;
  const P = lanePal(look, x.palette) ?? x.palette;
  s.content = content;
  s.dimmer = lit ? br : 0;
  // The Blinder whites out the screens as it does the rig (BL, L1952); Blackout wins.
  s.blast = x.toggles.blinder && !x.toggles.blackout ? 1 : 0;
  for (let k = 0; k < 3; k++) hexInto(s.palette[k], P[k]);
  if (s.edge) {
    const I = lit ? look.lvl * (0.4 + 0.6 * x.features.kick) : 0;
    hexInto(s.edge, P[0]);
    s.edge.r *= I;
    s.edge.g *= I;
    s.edge.b *= I;
  }
}

// ── Mirror balls, pixel bars, PAR washes and followspots ─────────
const spotRay: BeamRay = { origin: [0, 0, 0], dir: [0, 0, 0] };
const followAt: Vec3 = [0, 0, 0];

/**
 * The ball turns at MIRROR_DEG_PER_BEAT on the movement beat, so Freeze holds
 * it where it was as it holds a head. Its pin spots are fixed: each is aimed
 * at the ball from where mirrorSpotWorld hangs it, and only their level and
 * colour change. The spots are the item's colour unless the lane sets a
 * palette, as a one-colour laser is.
 */
function fillMirror(s: MirrorState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const turn = (mb * MIRROR_DEG_PER_BEAT * (it.speed ?? 1) * look.speed) % 360;
  s.rotDeg = turn < 0 ? turn + 360 : turn;
  const I0 = look.on && !x.toggles.blackout ? look.lvl : 0, I = I0 < BEAM_MIN_LEVEL ? 0 : I0;
  const pal = lanePal(look, x.palette);
  for (let i = 0; i < s.spots.length; i++) {
    const sp = s.spots[i];
    mirrorSpotWorld(it, i, spotRay);
    aimInto(sp, it.yaw, spotRay.dir[0], spotRay.dir[1], spotRay.dir[2]);
    sp.dimmer = I;
    hexInto(sp.color, pal ? pal[0] : it.color);
  }
}

/** doTubes' pattern over the bar's 24 pixels: each pixel is one unit of the chase, in its own colour. */
function fillPixelBar(s: PixelBarState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const n = s.pixels.length, dv = drive(it, x.features), pat = patOf(look, it), pal = lanePal(look, x.palette);
  const on = look.on && !x.toggles.blackout, b = mb * (it.speed ?? 1) * look.speed;
  for (let i = 0; i < n; i++) {
    const k = it.flip ? n - 1 - i : i;
    let I = on ? look.lvl * tubePattern(pat, k, n, b, dv, x.features.kick) : 0;
    if (I < TUBE_MIN_LEVEL) I = 0;
    const c = colorInto(s.pixels[i], it, k, k / n, pal, x.palette, mb, x.beat);
    c.r *= I;
    c.g *= I;
    c.b *= I;
  }
}

/** Every can of the row takes one colour and one dimmer: the lane's level on the item's driver. */
function fillPar(s: ParState, it: StageItem, look: LaneLook, x: FixtureInput, mb: number): void {
  const I = look.on && !x.toggles.blackout ? look.lvl * drive(it, x.features) : 0;
  s.dimmer = I < BEAM_MIN_LEVEL ? 0 : I;
  colorInto(s.color, it, 0, 0, lanePal(look, x.palette), x.palette, mb, x.beat);
}

/** Aimed at the DJ every frame, so moving the booth moves the pool. Always its own colour: a followspot lights a person. */
function fillFollow(s: FollowState, it: StageItem, look: LaneLook, x: FixtureInput, stage: Stage): void {
  const b = s.beam;
  followTarget(stage, followAt);
  beamWorld(it, 0, b, spotRay);
  const o = spotRay.origin;
  aimInto(b, it.yaw, followAt[0] - o[0], followAt[1] - o[1], followAt[2] - o[2]);
  b.iris = it.spread ?? 0;
  const I = look.on && !x.toggles.blackout ? look.lvl : 0;
  b.dimmer = I < BEAM_MIN_LEVEL ? 0 : I;
  hexInto(b.color, it.color);
}

// ── Frame ─────────
const rgb0 = (): Rgb => ({ r: 0, g: 0, b: 0 });
const beam0 = (): BeamState => ({ pan: 0, tilt: 0, color: rgb0(), dimmer: 0 });
const times = <T>(n: number, mk: () => T): T[] => Array.from({ length: n }, () => mk());

function blank(kind: FixtureKind, it: StageItem): FixtureState {
  const id = it.id;
  switch (kind) {
    case 'laser': return { kind, id, beams: times(beamCount(it), beam0) };
    case 'heads': return { kind, id, heads: times(unitCount(it), () => ({ ...beam0(), zoom: 0 })) };
    case 'tubes': return { kind, id, tubes: times(unitCount(it), () => times(PIXELS_PER_TUBE, rgb0)) };
    case 'strobe':
    case 'blinder': return { kind, id, units: times(unitCount(it), () => ({ dimmer: 0, color: rgb0() })) };
    case 'co2':
    case 'flame':
    case 'spark':
    case 'confetti': return { kind, id, units: times(unitCount(it), () => ({ firing: false, ageS: null })) };
    case 'screen': return { kind, id, content: 'off', dimmer: 0, blast: 0, palette: [rgb0(), rgb0(), rgb0()], edge: it.edge ? rgb0() : null };
    case 'mirrorball': return { kind, id, rotDeg: 0, spots: times(unitCount(it), beam0) };
    case 'pixelbar': return { kind, id, pixels: times(PIXELS_PER_BAR, rgb0) };
    case 'par': return { kind, id, color: rgb0(), dimmer: 0 };
    case 'followspot': return { kind, id, beam: { ...beam0(), iris: 0 } };
    case 'lowfog': return { kind, id, output: 0 };
  }
}

/** Whether a state from the frame being refilled still has this item's shape. */
function fits(s: FixtureState, it: StageItem): boolean {
  if (s.kind !== it.kind || s.id !== it.id) return false;
  switch (s.kind) {
    case 'laser': return s.beams.length === beamCount(it);
    case 'heads': return s.heads.length === unitCount(it);
    case 'tubes': return s.tubes.length === unitCount(it);
    case 'screen': return (s.edge !== null) === !!it.edge;
    case 'mirrorball': return s.spots.length === unitCount(it);
    // One state whatever the item's fields: 24 pixels, one colour, one beam or one output.
    case 'pixelbar':
    case 'par':
    case 'followspot':
    case 'lowfog': return true;
    default: return s.units.length === unitCount(it);
  }
}

/**
 * Every fixture's state for this frame. With `reuse` the frame is refilled in
 * place, so the live show's 60 fps loop builds no new states, arrays or
 * colours; only a state whose item has changed shape (or a frame from another
 * stage) is rebuilt.
 *
 * Freeze holds movement at `reuse.beat`, the beat the frame being refilled was
 * moved at: the mockup's frozenMb, taken when Freeze is pressed (L1886,
 * L1950). Without a frame to refill there is nothing to hold, so movement runs
 * from `beat`. Only movement holds; flashes, effects and colour-per-bar go on.
 */
export function computeFixtures(stage: Stage, i: FixtureInput, reuse?: FixtureFrame): FixtureFrame {
  const f: FixtureFrame = reuse ?? { tS: 0, beat: 0, haze: 0, fixtures: [] };
  const mb = i.toggles.freeze && reuse ? reuse.beat : i.beat;
  f.tS = i.tS;
  f.beat = mb;
  // Haze lives on the stage (ruling R1): the slider edits stage.haze.
  f.haze = stage.haze;
  const list = f.fixtures, L = i.lanes, ov = i.overrides;
  let n = 0;
  for (const it of stage.items) {
    const kind = it.kind;
    if (!isFixture(kind)) continue;
    let s = list[n];
    if (s === undefined || !fits(s, it)) list[n] = s = blank(kind, it);
    // An item's own look beats its lane's: that is how a pad lights one fixture or a group.
    const o = ov?.get(it.id);
    switch (s.kind) {
      case 'laser': fillLaser(s, it, o ?? L.lasers, i, mb); break;
      case 'heads': fillHeads(s, it, o ?? L.beams, i, mb); break;
      case 'tubes': fillTubes(s, it, o ?? L.tubes, i, mb); break;
      case 'strobe':
      case 'blinder': fillFlash(s, it, o ?? L.strobes, i.toggles); break;
      case 'co2':
      case 'flame':
      case 'spark':
      case 'confetti': fillEffect(s, o ?? L[s.kind], i.toggles.blackout); break;
      case 'screen': fillScreen(s, it, o ?? L.screens, i); break;
      case 'mirrorball': fillMirror(s, it, o ?? L.mirrorball, i, mb); break;
      case 'pixelbar': fillPixelBar(s, it, o ?? L.pixels, i, mb); break;
      case 'par': fillPar(s, it, o ?? L.wash, i, mb); break;
      case 'followspot': fillFollow(s, it, o ?? L.follow, i, stage); break;
      case 'lowfog': {
        // Blackout is lights only (a signed-off exemption to Phase 1's "overrides
        // everything"): a fog machine keeps running through it, as the haze does.
        const look = o ?? L.fog;
        s.output = look.on ? look.lvl : 0;
        break;
      }
    }
    n++;
  }
  list.length = n;
  return f;
}

// ── Geometry ─────────
/**
 * Where a beam starts and points in the room: the mockup's rowPos (L961) and
 * dirOf (L944). A laser's beams all leave its one aperture at the item's
 * position; unit i of any other row hangs at rowPos. `flip` does not enter
 * here, because in the mockup it never moves or turns a unit: it only changes
 * which part of a pattern each unit plays, and computeFixtures has applied
 * that already. Pass `out` to fill a ray in place.
 */
export function beamWorld(item: StageItem, unit: number, b: BeamState, out?: BeamRay): BeamRay {
  const r = out ?? { origin: [0, 0, 0], dir: [0, 0, 0] };
  const yaw = item.yaw * DEG, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const o = item.kind === 'laser' ? 0 : (unit - (unitCount(item) - 1) / 2) * (item.gap || 1);
  r.origin[0] = item.x + cy * o;
  r.origin[1] = item.y;
  r.origin[2] = item.z - sy * o;
  const az = b.pan * DEG, el = b.tilt * DEG, ce = Math.cos(el), x = Math.sin(az) * ce, z = Math.cos(az) * ce;
  r.dir[0] = x * cy + z * sy;
  r.dir[1] = Math.sin(el);
  r.dir[2] = -x * sy + z * cy;
  return r;
}

/**
 * The inverse of beamWorld's turn: the pan and tilt, in an item's own frame
 * at `yawDeg`, that point along world direction (dx, dy, dz). The followspot
 * and the pin spots aim with it, so beamWorld of what they write lands on
 * what they were aimed at.
 */
function aimInto(b: BeamState, yawDeg: number, dx: number, dy: number, dz: number): void {
  const yaw = yawDeg * DEG, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const lx = dx * cy - dz * sy, lz = dx * sy + dz * cy;
  b.pan = Math.atan2(lx, lz) / DEG;
  b.tilt = Math.atan2(dy, Math.hypot(lx, lz)) / DEG;
}

/**
 * Where pin spot `i` of a mirror ball hangs and points: 4 m out horizontally
 * at azimuth 360·i/count from the ball's own +z (turned by its yaw, positive
 * toward its +x as a pan is), 2 m below the ball, aimed at the ball. Pass
 * `out` to fill a ray in place.
 */
export function mirrorSpotWorld(item: StageItem, i: number, out?: BeamRay): BeamRay {
  const r = out ?? { origin: [0, 0, 0], dir: [0, 0, 0] };
  const az = (item.yaw + (360 * i) / unitCount(item)) * DEG;
  const ox = Math.sin(az) * MIRROR_SPOT_OUT_M, oz = Math.cos(az) * MIRROR_SPOT_OUT_M;
  r.origin[0] = item.x + ox;
  r.origin[1] = item.y - MIRROR_SPOT_DROP_M;
  r.origin[2] = item.z + oz;
  const len = Math.hypot(MIRROR_SPOT_OUT_M, MIRROR_SPOT_DROP_M);
  r.dir[0] = -ox / len;
  r.dir[1] = MIRROR_SPOT_DROP_M / len;
  r.dir[2] = -oz / len;
  return r;
}

/**
 * Where a followspot aims: the DJ at the first booth, then the middle of the
 * first deck, then a point 5 m in from the back wall, each at head height.
 * Pass `out` to fill it in place.
 */
export function followTarget(stage: Stage, out?: Vec3): Vec3 {
  const t: Vec3 = out ?? [0, 0, 0];
  let deck: StageItem | null = null;
  for (const it of stage.items) {
    if (it.kind === 'booth') {
      t[0] = it.x;
      t[1] = it.y + FOLLOW_EYE_M;
      t[2] = it.z;
      return t;
    }
    if (it.kind === 'deck' && deck === null) deck = it;
  }
  if (deck) {
    t[0] = deck.x;
    t[1] = (deck.h ?? 0) + FOLLOW_EYE_M;
    t[2] = deck.z;
    return t;
  }
  t[0] = 0;
  t[1] = FOLLOW_EYE_M;
  t[2] = stage.room.z0 + FOLLOW_NO_STAGE_INSET_M;
  return t;
}

/** rayLen (L945): how far a beam goes before it hits a wall, the floor or the ceiling. */
export function rayLength(room: Room, o: Readonly<Vec3>, d: Readonly<Vec3>): number {
  const x0 = -room.w / 2, x1 = room.w / 2, y1 = room.h, z0 = room.z0 + BACK_WALL_INSET_M, z1 = room.z0 + room.d;
  let t = MAX_BEAM_M;
  if (d[0] > 1e-6) t = Math.min(t, (x1 - o[0]) / d[0]);
  else if (d[0] < -1e-6) t = Math.min(t, (x0 - o[0]) / d[0]);
  if (d[1] > 1e-6) t = Math.min(t, (y1 - o[1]) / d[1]);
  else if (d[1] < -1e-6) t = Math.min(t, (FLOOR_M - o[1]) / d[1]);
  if (d[2] > 1e-6) t = Math.min(t, (z1 - o[2]) / d[2]);
  else if (d[2] < -1e-6) t = Math.min(t, (z0 - o[2]) / d[2]);
  return Math.max(t, MIN_BEAM_M);
}

/** The crowd areas, as the mockup's ZONES (L883). Crowd items have no yaw there either. */
export function audienceZones(stage: Stage): { x0: number; x1: number; z0: number; z1: number }[] {
  const out: { x0: number; x1: number; z0: number; z1: number }[] = [];
  for (const c of stage.items) {
    if (c.kind !== 'crowd') continue;
    const w = c.w ?? 0, d = c.d ?? 0;
    out.push({ x0: c.x - w / 2, x1: c.x + w / 2, z0: c.z - d / 2, z1: c.z + d / 2 });
  }
  return out;
}

/**
 * inZone (L953): whether any part of a beam of `lengthM` runs under 3 m over a
 * crowd area, which is what a laser output must blank. The zones and the
 * mockup's clipAxis are inlined so a per-frame safety count allocates nothing.
 */
export function beamInZone(stage: Stage, o: Readonly<Vec3>, d: Readonly<Vec3>, lengthM: number): boolean {
  const H = AUDIENCE_SAFE_HEIGHT_M, ox = o[0], oy = o[1], oz = o[2], dx = d[0], dy = d[1], dz = d[2];
  let t0 = 0, t1 = lengthM;
  if (Math.abs(dy) < 1e-6) {
    if (oy >= H) return false;
  } else {
    const th = (H - oy) / dy;
    if (dy > 0) {
      if (oy >= H) return false;
      t1 = Math.min(t1, th);
    } else if (oy >= H) t0 = Math.max(t0, th);
  }
  if (t0 >= t1) return false;
  for (const c of stage.items) {
    if (c.kind !== 'crowd') continue;
    const w = c.w ?? 0, dd = c.d ?? 0;
    let a = t0, b = t1;
    if (Math.abs(dx) < 1e-9) {
      if (!(ox >= c.x - w / 2 && ox <= c.x + w / 2)) continue;
    } else {
      let p = (c.x - w / 2 - ox) / dx, q = (c.x + w / 2 - ox) / dx;
      if (p > q) { const s = p; p = q; q = s; }
      if (p > a) a = p;
      if (q < b) b = q;
      if (!(a < b)) continue;
    }
    if (Math.abs(dz) < 1e-9) {
      if (!(oz >= c.z - dd / 2 && oz <= c.z + dd / 2)) continue;
    } else {
      let p = (c.z - dd / 2 - oz) / dz, q = (c.z + dd / 2 - oz) / dz;
      if (p > q) { const s = p; p = q; q = s; }
      if (p > a) a = p;
      if (q < b) b = q;
      if (!(a < b)) continue;
    }
    return true;
  }
  return false;
}

// ── Sound ─────────
/** beamWorld's straight-ahead beam: only its origin is read, so a sub unit sits where its row slot is. */
const ROW_SLOT: BeamState = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };

/**
 * Every point the acoustic model hears from, in `stage.items` order: the one
 * place sound geometry is resolved. A speaker, front fill or delay tower is
 * one source, with a line array's boxes in `boxes`. Each sub unit is its own
 * source at the origin beamWorld gives that unit, the same row maths the 3D
 * rig and the plan place it with: acoustics.ts takes these points and does no
 * row maths of its own, so a sub it hears is never somewhere other than where
 * it is drawn. A field the item leaves off takes its kind's default.
 */
export function soundSources(stage: Stage): SoundSource[] {
  const out: SoundSource[] = [];
  for (const it of stage.items) {
    const kind = it.kind;
    if (kind === 'sub') {
      for (let u = 0; u < unitCount(it); u++) {
        const o = beamWorld(it, u, ROW_SLOT).origin;
        out.push({
          id: it.id, unit: u, name: it.name, kind, x: o[0], y: o[1], z: o[2], yawDeg: it.yaw,
          aimDeg: 0, coverageDeg: SUB_COVERAGE_DEG, levelDb: it.levelDb ?? 0, delayMs: it.delayMs ?? 0, invert: it.invert ?? false, boxes: 1,
        });
      }
    } else if (kind === 'speaker' || kind === 'frontfill' || kind === 'delaytower') {
      const d = SOUND_DEFAULTS[kind];
      out.push({
        id: it.id, unit: 0, name: it.name, kind, x: it.x, y: it.y, z: it.z, yawDeg: it.yaw,
        aimDeg: it.aim ?? d.aimDeg, coverageDeg: it.coverage ?? d.coverageDeg, levelDb: it.levelDb ?? d.levelDb,
        delayMs: it.delayMs ?? 0, invert: it.invert ?? false, boxes: unitCount(it),
      });
    }
  }
  return out;
}
