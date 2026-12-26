// Draws one FixtureFrame: the drawing half of the mockup's fixture logic
// (emitLaser to fountain, L975-L1097). Everything a real fixture does comes
// from the frame and nothing else (spec D10): no lanes, no cues, no features.
// A DMX output reading the same frame shows the same show, so what this draws
// is what the hardware would do, not a second opinion of it.
//
// Two things the frame does not carry, by design, so the preview draws them
// from what it has:
// - A laser's lens flare used the mockup's I0, but a `sheet` beam's dimmer is
//   already 0.45·I0 and every beam of a laser shares one dimmer, so the frame
//   cannot tell a sheet apart. The flare under `sheet` is drawn 0.45× the
//   mockup's. Hardware has no lens flare to get wrong.
// - An effect lane's level is not in the frame (every auto cue uses 1), so the
//   particles are drawn at full level.
import type { BeamState, FixtureFrame, FixtureState, Rgb, Room, Stage, StageItem } from '../types';
import { PIXELS_PER_TUBE, beamInZone, beamWorld, rayLength, type BeamRay } from '../fixtures';
import { finish, finishPoints, pointAt, putBeam, type Layers, type PointLayer } from './beams';
import type { ScreenInputs, ScreenSet } from './screens';
import type { Emit, Specials } from './specials';

const DEG = Math.PI / 180;
/** Below this the mockup's emitTube draws nothing (L985). */
const TUBE_MIN_LEVEL = 0.003;
/** The mockup's laser flare is the fan's mean colour at 1.2× its level (L1028). */
const LASER_FLARE_GAIN = 1.2;
/** Effect lane level: not in the frame, and 1 for every auto cue. */
const FX_LEVEL = 1;
const TUBE_RADIUS_M = 0.045;
const EDGE_RADIUS_M = 0.03;

type ScreenState = Extract<FixtureState, { kind: 'screen' }>;

// Must match fixtures.ts's allowlist: the frame is walked by index, so a kind
// missing here leaves every fixture after it a state behind, and none of them draws.
const FIXTURE_KINDS: ReadonlySet<string> = new Set<FixtureState['kind']>([
  'laser', 'heads', 'tubes', 'strobe', 'blinder', 'screen', 'co2', 'flame', 'spark',
  'mirrorball', 'pixelbar', 'par', 'followspot', 'confetti', 'lowfog',
]);
/** specials.ts's kinds. They skip a hidden id's light themselves: three keep something past the frame (a ball, paper, fog). */
const SPECIAL_KINDS: ReadonlySet<string> = new Set<FixtureState['kind']>(['mirrorball', 'pixelbar', 'par', 'followspot', 'confetti', 'lowfog']);

// ── Seeds ─────────
// The mockup's rand01 and hashStr (L557-L558). Only the look depends on them
// here (which particle goes where, who stands where in the crowd), so they
// need to be stable, not to agree with fixtures.ts's copies. The index loop
// differs from the mockup's for...of only for ids with characters outside
// the BMP, and walks a string without making an iterator.
export function rand01(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
export function hashStr(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h;
}

// ── Painter ─────────
export interface Painter {
  /** How much light the haze picked up this frame, linear RGB. Tints the background. */
  readonly hz: number[];
  /** The brightest strobe or blinder flash this frame, for the room flash. */
  flash: number;
  /** Laser beams this frame, and how many dip under 3 m over a crowd area. A laser solo or mute hides still counts: these describe the show. */
  zIn: number;
  zAll: number;
  /** Fixture states drawn this frame, lit or dark: matched to their item and not hidden by solo or mute. */
  drawn: number;
  /** `blast` is the Blinder button's white over every flare (the mockup's BL). */
  begin(room: Room, haze: number, blast: number): void;
  /**
   * Draws every fixture, and each screen through `screens`. Returns the
   * screens' glow for the haze. A `hidden` id's light is not drawn and its
   * body (rig.ts) stays; the frame itself is only read, so solo and mute never
   * reach an output.
   */
  fixtures(stage: Stage, f: FixtureFrame, screens: ScreenSet, sx: ScreenInputs, hidden: ReadonlySet<string>): number;
  /** One lit strip: a tube segment, a deck lip or a zone outline. */
  tube(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, r: number, cr: number, cg: number, cb: number, I: number): void;
  end(): void;
}

/** `sp` draws the venue builder's six kinds, into its own layers and, through `Emit`, into these. */
export function createPainter(Ls: Layers, sp: Specials): Painter {
  const { coreL, glowL, coreT, glowT, wash, flares, hits, bigF, fxS, fxM, fxB } = Ls;
  let nL = 0, nT = 0, nW = 0, nF = 0, nH = 0, nG = 0, nS = 0, nM = 0, nB = 0;
  let room: Room = { w: 0, d: 0, h: 0, z0: 0 }, haze = 0, BL = 0;
  const hz = [0, 0, 0];
  const ray: BeamRay = { origin: [0, 0, 0], dir: [0, 0, 0] };
  // Rows of strobes, tubes and effects have no beam; beamWorld still says where each unit hangs.
  const still: BeamState = { pan: 0, tilt: 0, color: { r: 0, g: 0, b: 0 }, dimmer: 0 };
  const P: Painter = {
    hz, flash: 0, zIn: 0, zAll: 0, drawn: 0,
    begin, fixtures, tube, end,
  };
  // A hidden screen stays up as a black panel. It is painted from this copy
  // with the light taken out, never from the frame's own state: an output
  // reads that same object after the preview.
  const darkScreen: ScreenState = { kind: 'screen', id: '', content: 'off', dimmer: 0, blast: 0, palette: [{ r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }], edge: null };

  function begin(r: Room, h: number, blast: number): void {
    nL = nT = nW = nF = nH = nG = nS = nM = nB = 0;
    P.zIn = P.zAll = P.drawn = 0;
    hz[0] = hz[1] = hz[2] = 0;
    P.flash = 0;
    room = r;
    haze = h;
    BL = blast;
  }

  // ── Emitters ─────────
  /** A laser beam to the first surface it hits, a dot where it lands, and its share of the haze. */
  function laserBeam(c: Rgb, I: number): number {
    if (nL >= coreL.max) return 0;
    const o = ray.origin, d = ray.dir;
    const L = rayLength(room, o, d);
    thinRay(o[0], o[1], o[2], d[0], d[1], d[2], L, c.r, c.g, c.b, I);
    if (nH < hits.max) {
      const h = I * 0.45;
      pointAt(hits, nH++, o[0] + d[0] * L, o[1] + d[1] * L, o[2] + d[2] * L, c.r * h, c.g * h, c.b * h);
    }
    hz[0] += c.r * I;
    hz[1] += c.g * I;
    hz[2] += c.b * I;
    return L;
  }

  function tube(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, r: number, cr: number, cg: number, cb: number, I: number): void {
    if (nT >= coreT.max || I < TUBE_MIN_LEVEL) return;
    const k = I * 1.1, g = I * (0.12 + 0.2 * haze);
    putBeam(coreT, nT, ox, oy, oz, dx, dy, dz, L, r, cr * k, cg * k, cb * k);
    putBeam(glowT, nT, ox, oy, oz, dx, dy, dz, L, r * 7, cr * g, cg * g, cb * g);
    nT++;
  }

  /** A laser's core and glow, with no hit dot and no Safety count: the mirror ball's rays use it too. */
  function thinRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, r: number, g: number, b: number, I: number): void {
    if (nL >= coreL.max) return;
    const k = I * (0.06 + 0.94 * haze) * 1.5, gl = I * haze * 0.24;
    putBeam(coreL, nL, ox, oy, oz, dx, dy, dz, L, 0.01, r * k, g * k, b * k);
    putBeam(glowL, nL, ox, oy, oz, dx, dy, dz, L, 0.15, r * gl, g * gl, b * gl);
    nL++;
  }

  /** A moving head's cone, `ang` radians across, to the first surface it hits. */
  function washBeam(ang: number, c: Rgb, I: number): void {
    const o = ray.origin, d = ray.dir;
    const L = rayLength(room, o, d);
    cone(o[0], o[1], o[2], d[0], d[1], d[2], L, L * Math.tan(ang / 2), c.r, c.g, c.b, I);
  }
  function cone(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, L: number, R: number, r: number, g: number, b: number, I: number): void {
    if (nW >= wash.max) return;
    const k = I * (0.04 + 0.96 * haze) * 0.85;
    putBeam(wash, nW++, ox, oy, oz, dx, dy, dz, L, R, r * k, g * k, b * k);
    hz[0] += r * I * 2;
    hz[1] += g * I * 2;
    hz[2] += b * I * 2;
  }
  const E: Emit = { hz, cone, ray: thinRay, flare };

  function flare(x: number, y: number, z: number, r: number, g: number, b: number, I: number): void {
    if (nF < flares.max) pointAt(flares, nF++, x, y, z, r * I + BL, g * I + BL, b * I + BL);
  }
  function bigFlare(x: number, y: number, z: number, c: Rgb, I: number): void {
    if (nG < bigF.max) pointAt(bigF, nG++, x, y, z, c.r * I, c.g * I, c.b * I);
  }
  function pt(p: PointLayer, n: number, x: number, y: number, z: number, r: number, g: number, b: number): number {
    if (n >= p.max) return n;
    pointAt(p, n, x, y, z, r, g, b);
    return n + 1;
  }

  // ── Fixtures ─────────
  /**
   * `lit` false is a laser solo or mute hides: its beams are counted for the
   * Safety line and not drawn. Hardware still fires it, and that line has to
   * describe the room. Skipping the laser outright read "All 12 laser beams stay
   * above 3 m" with a muted laser's 12 more sweeping the crowd.
   */
  function laser(it: StageItem, beams: BeamState[], stage: Stage, lit: boolean): void {
    const n = beams.length;
    let I0 = 0;
    for (let i = 0; i < n; i++) if (beams[i].dimmer > I0) I0 = beams[i].dimmer;
    if (I0 <= 0) return;
    let cr = 0, cg = 0, cb = 0;
    for (let i = 0; i < n; i++) {
      const bm = beams[i];
      beamWorld(it, 0, bm, ray);
      // A lit beam the layer had no room for (mirror-ball spokes share it, and
      // a ball listed first takes it) is not drawn but is still in the room:
      // uncounted, the Safety line read "No lasers are on right now" with
      // every laser beam in the crowd.
      const L = (lit ? laserBeam(bm.color, bm.dimmer) : 0) || rayLength(room, ray.origin, ray.dir);
      if (L) {
        P.zAll++;
        if (beamInZone(stage, ray.origin, ray.dir, L)) P.zIn++;
      }
      cr += bm.color.r;
      cg += bm.color.g;
      cb += bm.color.b;
    }
    if (lit) flare(it.x, it.y, it.z, cr / n, cg / n, cb / n, I0 * LASER_FLARE_GAIN);
  }

  function heads(it: StageItem, hs: (BeamState & { zoom: number })[]): void {
    for (let i = 0; i < hs.length; i++) {
      const hd = hs[i];
      if (hd.dimmer <= 0) continue;
      beamWorld(it, i, hd, ray);
      washBeam(hd.zoom * DEG, hd.color, hd.dimmer);
      flare(ray.origin[0], ray.origin[1], ray.origin[2], hd.color.r, hd.color.g, hd.color.b, hd.dimmer);
    }
  }

  /** Each of a tube's 16 pixels is its own segment, bottom first, in the colour the frame gives it. */
  function tubes(it: StageItem, ts: Rgb[][]): void {
    const seg = (it.h ?? 0) / PIXELS_PER_TUBE;
    for (let i = 0; i < ts.length; i++) {
      beamWorld(it, i, still, ray);
      const x = ray.origin[0], y = ray.origin[1], z = ray.origin[2], px = ts[i];
      for (let p = 0; p < px.length; p++) {
        const c = px[p];
        if (c.r + c.g + c.b <= 0) continue;
        tube(x, y + p * seg, z, 0, 1, 0, seg, TUBE_RADIUS_M, c.r, c.g, c.b, 1);
      }
    }
  }

  function flashes(it: StageItem, blind: boolean, units: { dimmer: number; color: Rgb }[]): void {
    const n = units.length, yaw = it.yaw * DEG, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const u = units[i], I = u.dimmer, c = u.color;
      if (I <= 0) continue;
      beamWorld(it, i, still, ray);
      const x = ray.origin[0], y = ray.origin[1], z = ray.origin[2];
      if (blind) {
        bigFlare(x - rx * 0.12, y, z - rz * 0.12, c, I * 1.3);
        bigFlare(x + rx * 0.12, y, z + rz * 0.12, c, I * 1.3);
        hz[0] += c.r * I * 3;
        hz[1] += c.g * I * 3;
        hz[2] += c.b * I * 3;
      } else {
        tube(x - rx * 0.3, y, z - rz * 0.3, rx, 0, rz, 0.6, 0.05, c.r, c.g, c.b, I * 3);
        bigFlare(x, y, z, c, I * 1.5);
      }
      if (I > peak) peak = I;
    }
    // The room flashes with the rig, less for a short row.
    P.flash = Math.max(P.flash, peak * (blind ? 0.45 : 0.65) * Math.min(1, n / 4));
  }

  function effects(it: StageItem, kind: 'co2' | 'flame' | 'spark', units: { firing: boolean; ageS: number | null }[]): void {
    const seed = hashStr(it.id), h = it.h ?? 0;
    for (let u = 0; u < units.length; u++) {
      const a = units[u].ageS;
      if (a === null) continue;
      beamWorld(it, u, still, ray);
      const x = ray.origin[0], y = ray.origin[1], z = ray.origin[2], sd = seed + u * 977;
      // A fountain runs only while it is asked to; a CO2 or flame shot keeps
      // flying after the valve closes, so it is drawn for as long as it has an age.
      if (kind === 'spark') {
        if (units[u].firing) fountain(x, y, z, h, a, FX_LEVEL, sd);
      } else if (kind === 'co2') jet(x, y, z, h, a, FX_LEVEL, sd);
      else flameJet(x, y, z, h, a, FX_LEVEL, sd);
    }
  }

  // ── Particle effects ─────────
  // Analytic, as in the mockup: every particle's place is a function of the
  // shot's age and a fixed seed, so nothing is simulated or stored.
  function jet(x: number, y: number, z: number, h: number, a: number, lvl: number, sd: number): void {
    const D = 1, LIFE = 1.5, N = 46;
    for (let j = 0; j < N; j++) {
      const pa = a - (j / N) * D;
      if (pa < 0 || pa > LIFE) continue;
      const r1 = rand01(sd + j * 7), r2 = rand01(sd + j * 13), r3 = rand01(sd + j * 19);
      const up = h * (1 - Math.exp(-pa * 3.2)) * (0.75 + 0.4 * r1), rad = 0.1 + pa * 1.2 * r2, an = r3 * 6.283;
      const k = lvl * 0.09 * Math.pow(1 - pa / LIFE, 1.4) * Math.min(1, pa * 25);
      nB = pt(fxB, nB, x + Math.cos(an) * rad, y + up, z + Math.sin(an) * rad, 0.85 * k, 0.92 * k, k);
    }
  }

  function flameJet(x: number, y: number, z: number, h: number, a: number, lvl: number, sd: number): void {
    const D = 0.85, LIFE = 0.55, N = 40;
    let lit = 0;
    for (let j = 0; j < N; j++) {
      const pa = a - (j / N) * D;
      if (pa < 0 || pa > LIFE) continue;
      const f = pa / LIFE, r1 = rand01(sd + j * 7), r2 = rand01(sd + j * 13), r3 = rand01(sd + j * 19);
      const up = h * Math.pow(f, 0.75) * (0.75 + 0.45 * r1), rad = 0.08 + 0.55 * f * r2, an = r3 * 6.283, k = lvl * 0.55 * (1 - f);
      nM = pt(fxM, nM, x + Math.cos(an) * rad, y + 0.2 + up, z + Math.sin(an) * rad, k, k * (0.85 - 0.55 * f), k * (0.45 - 0.42 * f));
      lit += k;
    }
    if (lit > 0) {
      flare(x, y + 0.4, z, 1, 0.6, 0.2, Math.min(1.5, lit * 0.12));
      hz[0] += lit * 1.4;
      hz[1] += lit * 0.6;
      hz[2] += lit * 0.12;
    }
  }

  function fountain(x: number, y: number, z: number, h: number, age: number, lvl: number, sd: number): void {
    const LIFE = 1.1, N = 70, v0 = Math.sqrt(2 * 9.8 * h);
    for (let j = 0; j < N; j++) {
      const off = (j / N) * LIFE, k = Math.floor((age - off) / LIFE);
      if (k < 0) continue;
      const pa = age - off - k * LIFE;
      const r = rand01(sd + j * 31 + k * 977), r2 = rand01(sd + j * 57 + k * 389), r3 = rand01(sd + j * 11 + k * 131);
      const vu = v0 * (0.7 + 0.35 * r), vl = 0.9 * r2, an = r3 * 6.283, yy = y + vu * pa - 4.9 * pa * pa;
      if (yy < y - 0.05) continue;
      const kk = lvl * 0.9 * (1 - pa / LIFE);
      nS = pt(fxS, nS, x + Math.cos(an) * vl * pa, yy, z + Math.sin(an) * vl * pa, kk, kk * 0.8, kk * 0.45);
    }
    flare(x, y + 0.1, z, 1, 0.8, 0.5, lvl * 0.7);
    hz[0] += lvl * 0.8;
    hz[1] += lvl * 0.6;
    hz[2] += lvl * 0.3;
  }

  /** The strip round a screen's edge, its colour from the frame. */
  function edge(it: StageItem, s: ScreenState): void {
    const e = s.edge;
    if (!e || e.r + e.g + e.b <= 0) return;
    const w = it.w ?? 0, h = it.h ?? 0, yaw = it.yaw * DEG, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    // Pushed 6 cm forward of the screen, so it is not buried in the picture.
    const nx = Math.sin(yaw) * 0.06, nz = Math.cos(yaw) * 0.06;
    const bx = it.x - (rx * w) / 2 + nx, bz = it.z - (rz * w) / 2 + nz, y0 = it.y - h / 2, y1 = it.y + h / 2;
    tube(bx, y0, bz, rx, 0, rz, w, EDGE_RADIUS_M, e.r, e.g, e.b, 1);
    tube(bx, y1, bz, rx, 0, rz, w, EDGE_RADIUS_M, e.r, e.g, e.b, 1);
    tube(bx, y0, bz, 0, 1, 0, h, EDGE_RADIUS_M, e.r, e.g, e.b, 1);
    tube(bx + rx * w, y0, bz + rz * w, 0, 1, 0, h, EDGE_RADIUS_M, e.r, e.g, e.b, 1);
  }

  function fixtures(stage: Stage, f: FixtureFrame, screens: ScreenSet, sx: ScreenInputs, hidden: ReadonlySet<string>): number {
    const list = f.fixtures;
    let n = 0, sg = 0;
    sp.begin(stage.room, f.tS, hidden);
    for (const it of stage.items) {
      if (!FIXTURE_KINDS.has(it.kind)) continue;
      const s = list[n++];
      // A frame from before an edit can be a unit short or a fixture behind;
      // drawing it against the wrong item would light the wrong thing for a frame.
      if (s === undefined || s.id !== it.id || s.kind !== it.kind) continue;
      if (hidden.has(it.id)) {
        // Solo and mute hide a fixture's light; its body (rig.ts) stays. A
        // skipped screen's canvas would hold its last picture, a muted wall
        // frozen mid-frame, so it is painted black instead.
        if (s.kind === 'screen') {
          darkScreen.id = s.id;
          screens.paint(it, darkScreen, sx);
        }
        if (s.kind === 'laser') laser(it, s.beams, stage, false);
        if (!SPECIAL_KINDS.has(s.kind)) continue;
      } else P.drawn++;
      switch (s.kind) {
        case 'laser': laser(it, s.beams, stage, true); break;
        case 'heads': heads(it, s.heads); break;
        case 'tubes': tubes(it, s.tubes); break;
        case 'strobe': flashes(it, false, s.units); break;
        case 'blinder': flashes(it, true, s.units); break;
        case 'co2':
        case 'flame':
        case 'spark': effects(it, s.kind, s.units); break;
        case 'screen':
          sg += screens.paint(it, s, sx);
          edge(it, s);
          break;
        case 'mirrorball': sp.mirrorball(it, s, E); break;
        case 'pixelbar': sp.pixelbar(it, s, E); break;
        case 'par': sp.par(it, s, E); break;
        case 'followspot': sp.followspot(it, s, stage, E); break;
        case 'confetti': sp.confetti(it, s); break;
        case 'lowfog': sp.lowfog(it, s); break;
      }
    }
    return sg;
  }

  function end(): void {
    finish(coreL, nL);
    finish(glowL, nL);
    finish(coreT, nT);
    finish(glowT, nT);
    finish(wash, nW);
    finishPoints(flares, nF);
    finishPoints(hits, nH);
    finishPoints(bigF, nG);
    finishPoints(fxS, nS);
    finishPoints(fxM, nM);
    finishPoints(fxB, nB);
    sp.end(hz);
  }

  return P;
}
